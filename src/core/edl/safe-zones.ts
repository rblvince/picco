/**
 * Where TikTok's interface covers the 1080x1920 frame (spec §8.4): the top bar, the caption and buttons at
 * the bottom, the like/comment/share column on the right, a thin margin on the left. TikTok publishes no
 * organic pixel spec: these sit between the creator guides (108/320/120/60) and the In-Feed ad template
 * (240/660/120+180). Still to be checked on real screenshots of the app in docs/screenshots/.
 */
export const SAFE_ZONES = { top: 170, bottom: 420, right: 140, left: 60 } as const
