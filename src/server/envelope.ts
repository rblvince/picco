import type { Response } from 'express'

/** `{ success, data, error }` envelope shared by every API route. */
export const ok = (res: Response, data: unknown, status = 200): void => {
  res.status(status).json({ success: true, data, error: null })
}

export const fail = (res: Response, status: number, error: string): void => {
  res.status(status).json({ success: false, data: null, error })
}
