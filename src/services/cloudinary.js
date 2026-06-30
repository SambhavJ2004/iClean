const CLOUD_NAME = import.meta.env.VITE_CLOUDINARY_CLOUD_NAME
const UPLOAD_PRESET = import.meta.env.VITE_CLOUDINARY_UPLOAD_PRESET

/**
 * Uploads an image file to Cloudinary using an unsigned upload preset.
 * @param {File} file - The image File object to upload.
 * @returns {Promise<string>} The secure URL of the uploaded image.
 */
export async function uploadImage(file) {
  if (!file) {
    throw new Error('uploadImage: no file provided')
  }

  const formData = new FormData()
  formData.append('file', file)
  formData.append('upload_preset', UPLOAD_PRESET)

  let response
  try {
    response = await fetch(
      `https://api.cloudinary.com/v1_1/${CLOUD_NAME}/image/upload`,
      {
        method: 'POST',
        body: formData,
      }
    )
  } catch (err) {
    throw new Error(`Cloudinary upload failed: ${err.message}`)
  }

  if (!response.ok) {
    let detail = ''
    try {
      const errBody = await response.json()
      detail = errBody?.error?.message || ''
    } catch {
      // ignore body parse errors
    }
    throw new Error(
      `Cloudinary upload failed (${response.status})${detail ? `: ${detail}` : ''}`
    )
  }

  const data = await response.json()
  if (!data.secure_url) {
    throw new Error('Cloudinary upload succeeded but no secure_url was returned')
  }

  return data.secure_url
}

export default uploadImage
