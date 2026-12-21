// An analysis written interactively in Qwen Code (/ot-web). The web only displays it.
export interface Analysis {
  status: 'none' | 'ready' | 'stale' | 'invalid'
  text?: string
  createdAt?: string
}

export const maxAnalysis = 4000
