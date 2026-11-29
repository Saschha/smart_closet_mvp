import { readFile } from 'node:fs/promises'
import path from 'node:path'
import express from 'express'
import multer from 'multer'
import { isValidImageFile, isValidImageMime } from './validator.js'

const MAX_UPLOAD_MB = 10

// Keep uploads in memory so nothing is written to disk before validation passes.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_UPLOAD_MB * 1024 * 1024 } })

// Formats Gemini can read. Camera RAW is accepted for saving but can't be compared.
const GEMINI_MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' }

function geminiMimeFor(filename) {
  return GEMINI_MIME[path.extname(filename).toLowerCase()]
}

// Loads closet photos Gemini can read. Items whose file is missing on disk are skipped.
async function loadClosetImages(store, uploadDir) {
  const closetItems = []
  for (const item of await store.list()) {
    const mimeType = geminiMimeFor(item.filename)
    if (!mimeType) {
      continue
    }
    try {
      const buffer = await readFile(path.join(uploadDir, item.filename))
      closetItems.push({ id: item.id, buffer, mimeType, title: item.title })
    } catch (err) {
      if (err.code !== 'ENOENT') {
        throw err
      }
    }
  }
  return closetItems
}

// Resolves to normalized tags, or null if tagging is disabled, fails or exceeds timeoutMs.
// Never rejects, so a tagging problem can't fail the save.
async function tagWithTimeout(tagger, file, timeoutMs) {
  if (!tagger) {
    return null
  }
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Tagging timed out after ${timeoutMs} ms`)), timeoutMs)
  })
  try {
    return await Promise.race([tagger.tag(file.buffer, file.mimetype), timeout])
  } catch (err) {
    console.warn(`AI tagging skipped: ${err.message}`)
    return null
  } finally {
    clearTimeout(timer)
  }
}

// Returns { status, error } for an unacceptable wardrobe upload, or null if it's fine.
function wardrobeUploadError(file) {
  if (!file) {
    return { status: 400, error: 'No image provided' }
  }
  if (!isValidImageFile(file.originalname) || !isValidImageMime(file.mimetype)) {
    return { status: 415, error: 'Unsupported format' }
  }
  if (file.size === 0) {
    return { status: 400, error: 'Image is empty or unreadable' }
  }
  return null
}

export function createApp({ store, uploadDir, tagger, matcher, tagTimeoutMs = 15000 }) {
  const app = express()

  // Lets the separately hosted frontend (e.g. Netlify) call this API.
  app.use((req, res, next) => {
    res.set({
      'Access-Control-Allow-Origin': process.env.FRONTEND_URL || '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    })
    if (req.method === 'OPTIONS') {
      return res.sendStatus(204)
    }
    next()
  })

  app.use(express.json())
  app.use('/uploads', express.static(uploadDir))

  app.get('/api/health', (req, res) => {
    res.json({ status: 'ok' })
  })

  app.get('/api/wardrobe', async (req, res) => {
    res.json(await store.list())
  })

  app.post('/api/wardrobe', upload.single('image'), async (req, res) => {
    const file = req.file
    // Trim once so the validator, the extension lookup and the store all see the same name.
    if (file) file.originalname = file.originalname.trim()
    const problem = wardrobeUploadError(file)
    if (problem) {
      return res.status(problem.status).json({ error: problem.error })
    }

    const { title, note, tags } = req.body
    const aiTags = await tagWithTimeout(tagger, file, tagTimeoutMs)
    const item = await store.add({ buffer: file.buffer, originalname: file.originalname, title, note, tags, aiTags })
    res.status(201).json(item)
  })

  app.post('/api/check', upload.single('image'), async (req, res) => {
    const file = req.file
    if (!file) {
      return res.status(400).json({ error: 'No image provided' })
    }
    file.originalname = file.originalname.trim()
    const mimeType = geminiMimeFor(file.originalname)
    if (!isValidImageFile(file.originalname) || !isValidImageMime(file.mimetype) || !mimeType) {
      return res.status(415).json({ error: 'Unsupported format. Use JPG, PNG or WebP.' })
    }
    if (file.size === 0) {
      return res.status(400).json({ error: 'Image is empty or unreadable' })
    }
    if (!matcher) {
      return res.status(503).json({ error: 'Visual comparison service is not configured' })
    }

    const closetItems = await loadClosetImages(store, uploadDir)
    let result
    try {
      result = await matcher.compareItem({ newItem: { buffer: file.buffer, mimeType }, closetItems })
    } catch (err) {
      console.warn(`Visual comparison failed: ${err.message}`)
      return res.status(502).json({ error: 'Visual comparison failed, please try again' })
    }
    res.json({ hasMatch: result.hasMatch, matches: result.matches, comparedCount: closetItems.length })
  })

  // Errors thrown in a route or middleware become JSON instead of Express's default HTML page.
  app.use((err, req, res, next) => {
    if (res.headersSent) {
      return next(err)
    }
    // Multer errors are client mistakes (file too large, wrong field name) but carry no status.
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({ error: `Image is too large (max ${MAX_UPLOAD_MB} MB)` })
      }
      return res.status(400).json({ error: err.message })
    }
    const status = err.status >= 400 && err.status < 500 ? err.status : 500
    if (status === 500) {
      console.error(err)
    }
    res.status(status).json({ error: status === 500 ? 'Internal server error' : err.message })
  })

  return app
}
