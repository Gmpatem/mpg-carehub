const PBKDF2_ITERATIONS = 100_000

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary)
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

export function generatePinSalt(): string {
  const salt = new Uint8Array(16)
  crypto.getRandomValues(salt)
  return bytesToBase64(salt)
}

export async function derivePinHashBytes(
  pin: string,
  saltBase64: string,
): Promise<Uint8Array> {
  const enc = new TextEncoder()
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(pin),
    'PBKDF2',
    false,
    ['deriveBits'],
  )
  const saltBytes = base64ToBytes(saltBase64)
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes as BufferSource,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    256,
  )
  return new Uint8Array(bits)
}

export async function hashPin(
  pin: string,
): Promise<{ salt: string; hash: string }> {
  const salt = generatePinSalt()
  const bytes = await derivePinHashBytes(pin, salt)
  return { salt, hash: bytesToBase64(bytes) }
}

export async function verifyPin(
  pin: string,
  saltBase64: string,
  expectedHashBase64: string,
): Promise<boolean> {
  if (!saltBase64 || !expectedHashBase64 || !/^\d{4}$/.test(pin)) {
    return false
  }
  try {
    const derived = await derivePinHashBytes(pin, saltBase64)
    const expected = base64ToBytes(expectedHashBase64)
    if (derived.length !== expected.length) return false
    let diff = 0
    for (let i = 0; i < derived.length; i++) {
      diff |= derived[i] ^ expected[i]
    }
    return diff === 0
  } catch {
    return false
  }
}
