import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { NEWS_IMAGE_MAX_BYTES, pickNewsImageFiles } from './news-image-files.ts';

function image(name: string, size = 10, type = 'image/jpeg'): File {
  return new File([new Uint8Array(size)], name, { type });
}

describe('фотографии новости: проверка перед загрузкой', () => {
  it('пустое поле — это «без фото», а не ошибка', () => {
    const empty = new File([], '', { type: 'application/octet-stream' });
    assert.deepEqual(pickNewsImageFiles([empty]), { ok: true, files: [] });
    assert.deepEqual(pickNewsImageFiles([]), { ok: true, files: [] });
  });

  it('пропускает до трёх JPEG/PNG/WebP', () => {
    const files = [image('a.jpg'), image('b.png', 10, 'image/png'), image('c.webp', 10, 'image/webp')];
    const result = pickNewsImageFiles(files);
    assert.equal(result.ok, true);
    assert.equal(result.ok && result.files.length, 3);
  });

  it('четвёртое фото — ошибка, с учётом уже прикреплённых', () => {
    assert.equal(pickNewsImageFiles([image('a'), image('b'), image('c'), image('d')]).ok, false);
    assert.equal(pickNewsImageFiles([image('a'), image('b')], 2).ok, false);
    assert.equal(pickNewsImageFiles([image('a')], 2).ok, true);
  });

  it('отклоняет файл больше 5 МБ и чужой формат', () => {
    const big = pickNewsImageFiles([image('big.jpg', NEWS_IMAGE_MAX_BYTES + 1)]);
    assert.deepEqual(big, { ok: false, error: 'Файл «big.jpg» больше 5 МБ' });

    const gif = pickNewsImageFiles([image('a.gif', 10, 'image/gif')]);
    assert.equal(gif.ok, false);
  });
});
