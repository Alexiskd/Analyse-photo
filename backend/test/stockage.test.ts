import { test } from 'node:test';
import assert from 'node:assert/strict';
import { imageMime } from '../src/analysis/apprentissage/learning-store';

test('photo enregistrée : type WebP ou JPEG reconnu par ses premiers octets', () => {
  const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x24, 0, 0, 0]), Buffer.from('WEBPVP8 '), Buffer.alloc(8)]);
  assert.equal(imageMime(webp), 'image/webp');
  assert.equal(imageMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0])), 'image/jpeg');
  assert.equal(imageMime(Buffer.alloc(0)), 'image/jpeg');
});
