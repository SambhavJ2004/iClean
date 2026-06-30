import { GoogleGenerativeAI } from '@google/generative-ai'

const genAI = new GoogleGenerativeAI(import.meta.env.VITE_GEMINI_API_KEY)

const model = genAI.getGenerativeModel({ model: 'gemini-3.5-flash' })

async function withRetry(fn, retries = 3, delayMs = 1500) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      return await fn()
    } catch (error) {
      const is503 =
        error?.message?.includes('503') ||
        error?.message?.includes('ServiceUnavailable') ||
        error?.message?.includes('overloaded')
      const is429 =
        error?.message?.includes('429') ||
        error?.message?.includes('quota') ||
        error?.message?.includes('rate')

      if ((is503 || is429) && attempt < retries) {
        console.warn(
          `Gemini attempt ${attempt} failed (${is503 ? '503' : '429'}), retrying in ${delayMs}ms...`
        )
        await new Promise((res) => setTimeout(res, delayMs * attempt))
        continue
      }
      throw error
    }
  }
}

/**
 * Analyzes a civic issue photo with Gemini and returns structured details.
 * @param {string} base64ImageData - Base64-encoded image data (no data: prefix).
 * @param {string} mimeType - The image MIME type (e.g. "image/jpeg").
 * @returns {Promise<{category:string,title:string,severity:number,severityReason:string,aiDescription:string}>}
 */
export async function analyzeIssueImage(base64ImageData, mimeType) {
  try {
    const result = await withRetry(async () => {
      const model = genAI.getGenerativeModel({ model: 'gemini-2.5-flash' })
      const imagePart = { inlineData: { data: base64ImageData, mimeType } }
      const prompt = `You are an AI assistant for iClean, a civic issue reporting platform.
Analyze this image and identify the community/civic issue present.

Respond ONLY with a valid JSON object — no markdown, no backticks, no explanation:
{
  "category": "<exactly one of: Pothole, Broken Streetlight, Garbage/Waste, Water Leakage, Damaged Road, Encroachment, Sewage, Other>",
  "title": "<concise 8-12 word formal title describing the specific issue>",
  "severity": <integer 1-5: 1=minor, 2=low, 3=moderate, 4=high, 5=critical/dangerous>,
  "severityReason": "<one sentence explaining the severity rating>",
  "aiDescription": "<2-3 sentences describing the issue formally as a citizen complaint>"
}
If no civic issue is visible, return category Other and describe what you see in aiDescription.`
      const res = await model.generateContent([prompt, imagePart])
      const text = res.response.text()
      const cleaned = text.replace(/```json|```/g, '').trim()
      return JSON.parse(cleaned)
    })
    return result
  } catch (error) {
    console.error('analyzeIssueImage failed after retries:', error?.message)
    // Return error signal so UI can show proper message
    return {
      category: 'Other',
      title: '',
      severity: 3,
      severityReason: '',
      aiDescription: '',
      _error: error?.message?.includes('503')
        ? '503'
        : error?.message?.includes('429')
          ? '429'
          : 'unknown',
    }
  }
}

/**
 * Generates a formal municipal complaint letter for an issue using Gemini.
 * @param {object} issue - The issue object.
 * @returns {Promise<string>} The plain-text complaint letter.
 */
export async function generateComplaint(issue) {
  const prompt = `You are a civic complaint writing assistant.
Generate a formal complaint letter for the following community issue:

Title: ${issue.title}
Category: ${issue.category}
Severity: ${issue.severity}/5
Location: ${issue.location?.address || 'Not specified'}
Description: ${issue.description || 'No additional description provided'}
Status: ${issue.status}
Reported by: ${issue.reportedBy?.name || 'A concerned citizen'}
Verified by ${issue.verificationCount || 0} citizens

Write a formal complaint letter addressed to the relevant municipal authority.
Include today's date (${new Date().toLocaleDateString('en-IN')}),
formal salutation to the correct department based on the category,
clear description, location, urgency based on severity level,
and a request for prompt resolution within an appropriate timeframe.
Close with [YOUR NAME] and [YOUR CONTACT] as placeholders.
Plain text only, no markdown formatting.`

  const result = await withRetry(async () => {
    const model = genAI.getGenerativeModel({ model: 'gemini-2.5-flash' })
    const res = await model.generateContent(prompt)
    return res.response.text()
  })
  return result
}

/**
 * Assesses whether a resolution proof photo credibly shows the issue is fixed,
 * using the issue's text context (no original image is fetched).
 * @param {string} resolutionB64 - Base64 of the resolution proof image (no prefix).
 * @param {string} resolutionMimeType - MIME type of the resolution image.
 * @param {object} issue - The issue object.
 * @returns {Promise<{verified:boolean,confidence:number,reason:string,remainingConcerns:string,_error?:boolean}>}
 */
export async function verifyResolution(resolutionB64, resolutionMimeType, issue) {
  try {
    const result = await withRetry(async () => {
      const model = genAI.getGenerativeModel({ model: 'gemini-2.5-flash' })

      const resolutionPart = {
        inlineData: { data: resolutionB64, mimeType: resolutionMimeType || 'image/jpeg' },
      }

      const prompt = `You are an AI verification system for iClean, a civic issue platform.

The following civic issue was reported:
- Title: ${issue.title}
- Category: ${issue.category}
- Original severity: ${issue.severity}/5
- Description: ${issue.description || 'No description provided'}
- Location: ${issue.location?.address}

The attached image is a RESOLUTION PROOF photo submitted by an admin
claiming the issue has been fixed.

Analyze whether this resolution photo credibly shows the issue has been resolved.
Consider: Is the area clean/repaired? Does it match the reported location type?
Does it show resolution of a ${issue.category} issue?

Respond ONLY with valid JSON, no markdown:
{
  "verified": <true if issue appears resolved, false if not>,
  "confidence": <integer 0-100>,
  "reason": "<2-3 sentences explaining your assessment>",
  "remainingConcerns": "<any issues still visible, or empty string>"
}`

      const res = await model.generateContent([prompt, resolutionPart])
      const text = res.response.text()
      const cleaned = text.replace(/```json|```/g, '').trim()
      return JSON.parse(cleaned)
    })
    return result
  } catch (error) {
    console.error('verifyResolution error:', error?.message)
    return {
      verified: false,
      confidence: 0,
      reason: 'AI verification unavailable. Please verify manually.',
      remainingConcerns: '',
      _error: true,
    }
  }
}

/**
 * Generates a brief, actionable AI insight for an area's civic issue data.
 * @param {Array<object>} issues - The issues to analyze.
 * @param {string} areaName - The display name of the area.
 * @returns {Promise<string|null>} The insight text, or null on failure.
 */
export async function generateAreaInsight(issues, areaName) {
  try {
    const result = await withRetry(async () => {
      const model = genAI.getGenerativeModel({ model: 'gemini-2.5-flash' })

      const summary = {
        total: issues.length,
        resolved: issues.filter((i) => i.status === 'resolved').length,
        pending: issues.filter((i) => i.status !== 'resolved').length,
        categories: issues.reduce((acc, i) => {
          acc[i.category] = (acc[i.category] || 0) + 1
          return acc
        }, {}),
        avgSeverity:
          issues.length > 0
            ? (
                issues.reduce((s, i) => s + (i.severity || 3), 0) / issues.length
              ).toFixed(1)
            : 0,
        overdue: issues.filter((i) => {
          if (i.status === 'resolved') return false
          const d = i.createdAt?.toDate?.()
          if (!d) return false
          return Math.floor((new Date() - d) / 86400000) >= 3
        }).length,
      }

      const prompt = `You are a civic data analyst for iClean.
Analyze this community issue data for ${areaName || 'the area'} and write a brief 3-4 sentence insight.

Data: ${JSON.stringify(summary)}

Write a helpful, actionable insight for community members.
Mention the most common issue type, resolution progress, and one recommendation.
Be concise, factual, and encouraging. Plain text only.`

      const res = await model.generateContent(prompt)
      return res.response.text().trim()
    })
    return result
  } catch (error) {
    console.error('generateAreaInsight error:', error?.message)
    return null
  }
}

export { genAI, model }
export default model
