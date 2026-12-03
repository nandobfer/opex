import { describe, expect, it } from 'vitest'
import { inspectPrivateKeyText } from '@/lib/ssh/parse-key'
import { classifyPrivateKey, normalizePrivateKey, privateKeyMeta, PRIVATE_KEY_MESSAGES } from '@/lib/ssh/private-key'
import { ED25519_FINGERPRINT, ED25519_LOCKED_FINGERPRINT, ED25519_LOCKED_PASSPHRASE, ED25519_LOCKED_PRIVATE, ED25519_PRIVATE, ED25519_PUBLIC, RSA_PEM_FINGERPRINT, RSA_PEM_PRIVATE } from '../../helpers/ssh-keys'

/** OPE-241: chave privada enviada por arquivo ou colada (validação pura no navegador e inspeção no servidor). */

describe('classifyPrivateKey (puro: navegador e servidor)', () => {
  it('chave ed25519 OpenSSH válida: tipo e SHA256 iguais aos do ssh-keygen -lf, sem decifrar', async () => {
    const check = classifyPrivateKey(ED25519_PRIVATE)
    expect(check).toMatchObject({ ok: true, format: 'openssh', encrypted: false, type: 'ed25519' })
    if (!check.ok) throw new Error('esperava ok')
    expect(await privateKeyMeta(check)).toEqual({ type: 'ed25519', fingerprint: ED25519_FINGERPRINT, encrypted: false })
  })

  it('chave com senha é detectada, e a impressão digital sai mesmo assim (bloco público sem cifra)', async () => {
    const check = classifyPrivateKey(ED25519_LOCKED_PRIVATE)
    expect(check).toMatchObject({ ok: true, encrypted: true, type: 'ed25519' })
    if (!check.ok) throw new Error('esperava ok')
    expect((await privateKeyMeta(check)).fingerprint).toBe(ED25519_LOCKED_FINGERPRINT)
  })

  it('PEM RSA: aceita, tipo pelo cabeçalho e sem impressão no navegador (fica para o servidor)', () => {
    expect(classifyPrivateKey(RSA_PEM_PRIVATE)).toMatchObject({ ok: true, format: 'pem-rsa', encrypted: false, type: 'rsa', publicBlob: null })
    expect(classifyPrivateKey(RSA_PEM_PRIVATE.replace('-----BEGIN RSA PRIVATE KEY-----\n', '-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,00\n\n'))).toMatchObject({ ok: true, encrypted: true })
    expect(classifyPrivateKey('-----BEGIN ENCRYPTED PRIVATE KEY-----\nAAAA\n-----END ENCRYPTED PRIVATE KEY-----')).toMatchObject({ ok: true, format: 'pkcs8-encrypted', encrypted: true })
  })

  it('chave pública (.pub) é recusada com a mensagem que diz o que enviar', () => {
    expect(classifyPrivateKey(ED25519_PUBLIC)).toEqual({ ok: false, problem: 'public', message: PRIVATE_KEY_MESSAGES.public })
    expect(classifyPrivateKey('-----BEGIN PUBLIC KEY-----\nAAAA\n-----END PUBLIC KEY-----')).toMatchObject({ ok: false, problem: 'public' })
    expect(PRIVATE_KEY_MESSAGES.public).toContain('.pub')
  })

  it('vazio, formato desconhecido e OpenSSH corrompida', () => {
    expect(classifyPrivateKey('  \n ')).toMatchObject({ ok: false, problem: 'empty' })
    expect(classifyPrivateKey('qualquer coisa')).toMatchObject({ ok: false, problem: 'unknown' })
    expect(classifyPrivateKey('-----BEGIN OPENSSH PRIVATE KEY-----\nbm90LWEta2V5\n-----END OPENSSH PRIVATE KEY-----')).toMatchObject({ ok: false, problem: 'invalid' })
  })

  it('normaliza quebras do Windows e garante a quebra final', () => {
    expect(normalizePrivateKey(ED25519_PRIVATE.trim().replace(/\n/g, '\r\n'))).toBe(ED25519_PRIVATE.endsWith('\n') ? ED25519_PRIVATE : `${ED25519_PRIVATE}\n`)
  })
})

describe('inspectPrivateKeyText (servidor, ssh2)', () => {
  it('PEM RSA: tipo e impressão digital iguais aos do ssh-keygen', async () => {
    expect(await inspectPrivateKeyText(RSA_PEM_PRIVATE)).toEqual({ type: 'rsa', fingerprint: RSA_PEM_FINGERPRINT, encrypted: false, passphraseOk: null })
  })

  it('chave com senha: sem passphrase não confere; certa abre; errada é apontada', async () => {
    expect(await inspectPrivateKeyText(ED25519_LOCKED_PRIVATE)).toMatchObject({ encrypted: true, passphraseOk: null, fingerprint: ED25519_LOCKED_FINGERPRINT })
    expect(await inspectPrivateKeyText(ED25519_LOCKED_PRIVATE, ED25519_LOCKED_PASSPHRASE)).toMatchObject({ encrypted: true, passphraseOk: true, fingerprint: ED25519_LOCKED_FINGERPRINT })
    expect(await inspectPrivateKeyText(ED25519_LOCKED_PRIVATE, 'errada')).toMatchObject({ passphraseOk: false })
  })

  it('pública recusada com o motivo', async () => {
    await expect(inspectPrivateKeyText(ED25519_PUBLIC)).rejects.toMatchObject({ reason: 'public' })
  })
})

/** Chave OpenSSH com o corpo alterado por `edit` (mantém cabeçalho e rodapé PEM). */
function tamperedOpenSsh(edit: (bytes: Buffer) => Buffer): string {
  const body = ED25519_PRIVATE.replace(/-----[A-Z ]+-----/g, '').replace(/\s+/g, '')
  const bytes = edit(Buffer.from(body, 'base64'))
  const lines = bytes.toString('base64').match(/.{1,70}/g)!.join('\n')
  return `-----BEGIN OPENSSH PRIVATE KEY-----\n${lines}\n-----END OPENSSH PRIVATE KEY-----\n`
}
/** Fim do bloco público: magic(15) + cipher "none"(8) + kdf "none"(8) + opções(4) + nº de chaves(4) + bloco público(4+51). */
const PUBLIC_END = 15 + 8 + 8 + 4 + 4 + 4 + 51

describe('F10: OpenSSH corrompida depois do bloco público', () => {
  it('arquivo truncado logo depois do bloco público é recusado ao carregar', () => {
    expect(classifyPrivateKey(tamperedOpenSsh((bytes) => bytes.subarray(0, PUBLIC_END)))).toMatchObject({ ok: false, problem: 'invalid' })
    expect(classifyPrivateKey(tamperedOpenSsh((bytes) => bytes.subarray(0, PUBLIC_END + 20)))).toMatchObject({ ok: false, problem: 'invalid' })
  })

  it('parte privada com os checkint diferentes é recusada', () => {
    const broken = tamperedOpenSsh((bytes) => {
      const copy = Buffer.from(bytes)
      copy[PUBLIC_END + 7] = copy[PUBLIC_END + 7]! ^ 1
      return copy
    })
    expect(classifyPrivateKey(broken)).toMatchObject({ ok: false, problem: 'invalid' })
  })

  it('a chave inteira continua aceita', () => {
    expect(classifyPrivateKey(tamperedOpenSsh((bytes) => bytes))).toMatchObject({ ok: true, type: 'ed25519' })
  })
})
