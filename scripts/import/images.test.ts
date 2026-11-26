import { describe, expect, it } from 'vitest'
import type { ImageItem } from './pdf-layout.ts'
import { imageRegions, renderScale, strayTinyImages } from './images.ts'

const img = (x: number, y: number, width: number, height: number, page = 1): ImageItem => ({ kind: 'image', page, name: `${x}`, x, y, width, height })

describe('imageRegions', () => {
  it('keeps a single picture as is', () => {
    expect(imageRegions([img(85, 100, 300, 120)])).toEqual([{ page: 1, x0: 85, y0: 100, x1: 385, y1: 220 }])
  })

  it('merges an overlay icon into the picture under it', () => {
    const r = imageRegions([img(85, 270, 386, 139), img(377, 286, 11, 9)])
    expect(r).toHaveLength(1)
    expect(r[0]).toMatchObject({ x0: 85, x1: 471 })
  })

  it('merges pictures placed side by side, keeps distant ones apart', () => {
    expect(imageRegions([img(85, 292, 128, 143), img(227, 292, 169, 143)])).toHaveLength(1)
    expect(imageRegions([img(85, 638, 61, 77), img(171, 637, 123, 63)])).toHaveLength(2)
  })

  it('ignores tiny label images that are not on a picture', () => {
    const images = [img(85, 625, 249, 170), img(86, 610, 8, 12), img(85, 594, 10, 12)]
    const regions = imageRegions(images)
    expect(regions).toHaveLength(1)
    expect(strayTinyImages(images, regions)).toHaveLength(2)
  })

  it('does not merge images from different pages', () => {
    expect(imageRegions([img(85, 30, 300, 100, 3), img(85, 700, 300, 100, 4)])).toHaveLength(2)
  })
})

describe('renderScale', () => {
  it('targets ~1000 px within 2x..6x', () => {
    expect(renderScale({ page: 1, x0: 0, y0: 0, x1: 500, y1: 10 })).toBe(2)
    expect(renderScale({ page: 1, x0: 0, y0: 0, x1: 40, y1: 10 })).toBe(6)
    expect(renderScale({ page: 1, x0: 0, y0: 0, x1: 250, y1: 10 })).toBe(4)
  })
})
