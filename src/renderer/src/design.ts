import { designAddress, designSize } from '@shared/design'

/**
 * Turns a picture an agent drew (SVG) into the PNG that gets posted, or a JPEG when asked. The drawing is loaded as an image,
 * where the browser runs no scripts and fetches nothing, and painted onto a white canvas so a see-through
 * background doesn't come out black on sites that flatten it.
 */
export async function designToPng(svg: string, jpeg = false): Promise<Uint8Array> {
  const { width, height } = designSize(svg)
  const image = new Image()
  image.src = designAddress(svg)
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const pen = canvas.getContext('2d')
  if (!pen) throw new Error('No canvas to draw on.')
  pen.fillStyle = '#ffffff'
  pen.fillRect(0, 0, width, height)
  pen.drawImage(image, 0, 0, width, height)
  // Instagram only takes JPEGs, so a copy saved for it is made as one.
  const blob = await new Promise<Blob | null>((resolve) => (jpeg ? canvas.toBlob(resolve, 'image/jpeg', 0.92) : canvas.toBlob(resolve, 'image/png')))
  if (!blob) throw new Error("The picture couldn't be drawn.")
  return new Uint8Array(await blob.arrayBuffer())
}
