import {
  HEADER_SIZE,
  SframeAudioDecryptor,
  SframeAudioEncryptor,
} from '@/lib/webrtc/sframeAudioEncryptor';

describe('SframeAudioEncryptor & SframeAudioDecryptor', () => {
  it('encrypts and decrypts audio frames byte-for-byte across key ratchet epochs', async () => {
    const keyEpoch1 = {
      keyId: 1,
      epoch: 10,
      keyMaterial: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]),
    };
    const keyEpoch2 = {
      keyId: 2,
      epoch: 11,
      keyMaterial: new Uint8Array([16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1]),
    };

    const encryptor = new SframeAudioEncryptor(keyEpoch1);
    const decryptor = new SframeAudioDecryptor([keyEpoch1, keyEpoch2]);

    const rawFrame1 = new Uint8Array([0xaa, 0xbb, 0xcc, 0xdd, 0x01, 0x02]);
    const sealed1 = await encryptor.encryptFrame(rawFrame1);
    expect(sealed1.slice(HEADER_SIZE, HEADER_SIZE + rawFrame1.length)).not.toEqual(rawFrame1);

    const dec1 = await decryptor.decryptFrame(sealed1);
    expect(dec1.ok).toBe(true);
    expect(dec1.payload).toEqual(rawFrame1);
    expect(dec1.metadata).toEqual({ keyId: 1, epoch: 10, frameCounter: 0 });

    encryptor.ratchetKey(keyEpoch2, true);
    const rawFrame2 = new Uint8Array([0x11, 0x22, 0x33, 0x44]);
    const sealed2 = await encryptor.encryptFrame(rawFrame2);
    const dec2 = await decryptor.decryptFrame(sealed2);
    expect(dec2.ok).toBe(true);
    expect(dec2.payload).toEqual(rawFrame2);
    expect(dec2.metadata).toEqual({ keyId: 2, epoch: 11, frameCounter: 0 });

    encryptor.dispose();
  });

  it('rejects replayed and tampered frames cleanly without throwing', async () => {
    const key = { keyId: 3, epoch: 20, keyMaterial: new Uint8Array(16).fill(0x5a) };
    const encryptor = new SframeAudioEncryptor(key);
    const decryptor = new SframeAudioDecryptor([key]);

    const sealed = await encryptor.encryptFrame(new Uint8Array([10, 20, 30, 40]));
    expect((await decryptor.decryptFrame(sealed)).ok).toBe(true);

    const replay = await decryptor.decryptFrame(sealed);
    expect(replay.ok).toBe(false);
    expect(replay.reason).toContain('Stale or replayed');

    const tampered = new Uint8Array(
      await encryptor.encryptFrame(new Uint8Array([50, 60, 70, 80])),
    );
    tampered[16] ^= 0xff;
    const tamperRes = await decryptor.decryptFrame(tampered);
    expect(tamperRes.ok).toBe(false);
    expect(tamperRes.reason).toContain('Authentication tag mismatch');

    expect((await decryptor.decryptFrame(new Uint8Array([1, 2, 3]))).ok).toBe(false);

    encryptor.dispose();
  });
});
