import { fetchBlob } from '@/database/blob'

/**
 * 打开一个附件（ProjectDoc.fileId）。
 *
 * 附件是 Blob，不能直接拼链接：本地库从 IndexedDB 取，服务端从 /files 取，
 * 取到后转成临时 objectURL 交给浏览器，60 秒后回收，避免长会话内存堆积。
 */
export async function openAttachment(fileId?: string): Promise<boolean> {
  const r = await fetchBlob(fileId)
  if (!r) return false
  const url = URL.createObjectURL(r.blob)
  const win = window.open(url, '_blank', 'noopener')
  if (!win) {
    // 弹窗被拦截时退回同页打开，至少不静默失败
    window.location.href = url
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
  return true
}