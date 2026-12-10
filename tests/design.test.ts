import { mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DEMO_PICTURE } from '../src/main/demo'
import { isJpeg, isPng, storeDesign } from '../src/main/media'
import { cleanDesign, DESIGN_LIMIT, designAddress, designSize } from '../src/shared/design'

const square = (inside = '<rect width="1200" height="1200" fill="#123"/>', root = 'viewBox="0 0 1200 1200"') =>
  `<svg xmlns="http://www.w3.org/2000/svg" ${root}>${inside}</svg>`

describe('a picture an agent drew', () => {
  it('is accepted when it is a plain drawing and given a fixed size', () => {
    const made = cleanDesign(square('<defs><linearGradient id="g"/></defs><rect fill="url(#g)" width="10" height="10"/><use href="#g"/>'))
    expect(made).toMatchObject({ width: 1200, height: 1200 })
    if (typeof made === 'string') throw new Error(made)
    expect(made.svg).toMatch(/^<svg width="1200" height="1200" xmlns=/)
    expect(designSize(made.svg)).toEqual({ width: 1200, height: 1200 })
  })

  it('keeps its shape: wide and tall pictures get the matching height', () => {
    expect(cleanDesign(square('', 'viewBox="0 0 1200 628"'))).toMatchObject({ width: 1200, height: 628 })
    expect(cleanDesign(square('', 'viewBox="0 0 1080 1350"'))).toMatchObject({ width: 1200, height: 1500 })
  })

  it('gets the SVG namespace when the agent forgot it, and loses an XML header and its own size', () => {
    const made = cleanDesign('<?xml version="1.0"?>\n<svg width="100%" height=\'40\' viewBox="0 0 600 600"><circle r="5"/></svg>')
    if (typeof made === 'string') throw new Error(made)
    expect(made.svg).toBe('<svg width="1200" height="1200" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 600"><circle r="5"/></svg>')
  })

  it('is turned away with a reason when it is not one whole SVG', () => {
    expect(cleanDesign('   ')).toMatch(/empty/)
    expect(cleanDesign('A blue square with the headline on it')).toMatch(/complete SVG/)
    expect(cleanDesign('Here you go: ' + square())).toMatch(/complete SVG/)
    expect(cleanDesign('<svg viewBox="0 0 10 10"><rect/>')).toMatch(/complete SVG/)
    expect(cleanDesign('<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>')).toMatch(/viewBox/)
    expect(cleanDesign(square('', 'viewBox="0 0 1200 0"'))).toMatch(/above zero/)
    expect(cleanDesign(square('<!--' + 'x'.repeat(DESIGN_LIMIT) + '-->'))).toMatch(/too big/)
  })

  it('is turned away when its shape would be cropped in a feed', () => {
    expect(cleanDesign(square('', 'viewBox="0 0 1200 400"'))).toMatch(/cropped/)
    expect(cleanDesign(square('', 'viewBox="0 0 600 1200"'))).toMatch(/cropped/)
  })

  it.each([
    ['<script>alert(1)</script>', /Scripts/],
    ['<foreignObject><div>hi</div></foreignObject>', /foreignObject/],
    ['<image href="https://example.com/a.png"/>', /Embedded images/],
    ['<image href="data:image/png;base64,AAAA"/>', /Embedded images/],
    ['<rect onload="x()" width="1" height="1"/>', /Event attributes/],
    ['<a href="https://example.com"><rect/></a>', /href/],
    ["<use xlink:href='other.svg#a'/>", /href/],
    ['<a href="javascript:x()"><rect/></a>', /javascript/],
    ['<style>@import "https://example.com/a.css";</style>', /@import/],
    ['<rect fill="url(https://example.com/a.svg#g)"/>', /url\(\)/],
    ['<style>text { font-family: x; src: url("https://example.com/f.woff") }</style>', /url\(\)/],
    ['<iframe src="https://example.com"/>', /drawing elements/]
  ])('is turned away when it holds %s', (inside, why) => {
    expect(cleanDesign(square(inside))).toMatch(why)
  })

  it('is turned away when it brings its own DOCTYPE', () => {
    expect(cleanDesign('<svg viewBox="0 0 10 10"><!DOCTYPE x [<!ENTITY a "b">]><rect/></svg>')).toMatch(/DOCTYPE/)
  })

  it('becomes an address a picture element can show', () => {
    const address = designAddress(square('<text>50% off & more</text>'))
    expect(address.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true)
    expect(decodeURIComponent(address.split(',')[1])).toContain('50% off & more')
  })

  it('the demo picture passes its own rules', () => {
    expect(cleanDesign(DEMO_PICTURE)).toMatchObject({ width: 1200, height: 1200 })
  })
})

describe('keeping the finished PNG', () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 1, 2, 3])

  it('stores it under the approval as a picture the agent designed', () => {
    const dir = mkdtempSync(join(tmpdir(), 'design-'))
    const media = storeDesign(dir, 'ap-1', 'Picture by Sol for LinkedIn post.png', png, 'linkedin')
    expect(media).toEqual({ kind: 'image', mime: 'image/png', name: 'Picture by Sol for LinkedIn post.png', size: png.length, designed: true })
    expect(readdirSync(dir)).toEqual(['ap-1'])
    expect(new Uint8Array(readFileSync(join(dir, 'ap-1')))).toEqual(png)
  })

  it('refuses bytes that are not a PNG, a post that takes no file and an id that is not one of ours', () => {
    const dir = mkdtempSync(join(tmpdir(), 'design-'))
    expect(isPng(png)).toBe(true)
    expect(isPng(new TextEncoder().encode('<svg></svg> and then some'))).toBe(false)
    expect(isJpeg(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70]))).toBe(true)
    expect(isJpeg(png)).toBe(false)
    expect(() => storeDesign(dir, 'ap-1', 'a.png', new TextEncoder().encode('not a picture at all'), 'linkedin')).toThrow(/PNG/)
    expect(() => storeDesign(dir, 'ap-1', 'a.png', png, 'instagram')).toThrow(/can't be attached/)
    expect(() => storeDesign(dir, '../escape', 'a.png', png, 'linkedin')).toThrow(/Unknown approval/)
    expect(readdirSync(dir)).toEqual([])
  })
})
