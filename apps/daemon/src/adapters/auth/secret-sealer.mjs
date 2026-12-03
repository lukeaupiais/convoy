import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

async function sealingKey(file) {
  try {
    const value = Buffer.from((await readFile(file, 'utf8')).trim(), 'base64');
    if (value.length !== 32) throw new Error('Secret key is invalid.');
    return value;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const value = randomBytes(32);
    await writeFile(file, value.toString('base64'), { mode: 0o600, flag: 'wx' });
    return value;
  }
}

/**
 * Encrypts project secrets with AES-256-GCM. The key stays in a 0600 file beside
 * the provider credentials, apart from the runtime state that holds the sealed values.
 * `context` binds a sealed value to where it belongs, so it cannot be moved to another secret.
 */
export async function createSecretSealer(directory) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const key = await sealingKey(join(directory, 'project-secrets.key'));
  return {
    seal(value, context) {
      const nonce = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, nonce);
      cipher.setAAD(Buffer.from(context));
      const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
      return {
        nonce: nonce.toString('base64'),
        ciphertext: ciphertext.toString('base64'),
        tag: cipher.getAuthTag().toString('base64'),
      };
    },
    unseal(sealed, context) {
      const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(sealed.nonce, 'base64'));
      decipher.setAAD(Buffer.from(context));
      decipher.setAuthTag(Buffer.from(sealed.tag, 'base64'));
      return Buffer.concat([
        decipher.update(Buffer.from(sealed.ciphertext, 'base64')),
        decipher.final(),
      ]).toString('utf8');
    },
  };
}
