/** 文件类型识别：图标、颜色、可预览方式 */

export type FileKind = 'image' | 'pdf' | 'word' | 'excel' | 'ppt' | 'text' | 'archive' | 'video' | 'audio' | 'other'

export function extOf(name = ''): string {
  const i = name.lastIndexOf('.')
  return i >= 0 ? name.slice(i + 1).toLowerCase() : ''
}

export function kindOf(name = '', mime = ''): FileKind {
  const ext = extOf(name)
  const m = (mime || '').toLowerCase()
  if (m.startsWith('image/') || ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg', 'heic', 'heif'].includes(ext)) return 'image'
  if (m === 'application/pdf' || ext === 'pdf') return 'pdf'
  if (['doc', 'docx', 'rtf', 'odt'].includes(ext) || m.includes('word')) return 'word'
  if (['xls', 'xlsx', 'csv', 'ods'].includes(ext) || m.includes('spreadsheet') || m.includes('excel')) return 'excel'
  if (['ppt', 'pptx', 'odp'].includes(ext) || m.includes('presentation') || m.includes('powerpoint')) return 'ppt'
  if (['txt', 'md', 'json', 'log', 'xml', 'yml', 'yaml', 'ini', 'conf', 'ts', 'js', 'css', 'html', 'sql', 'sh'].includes(ext) || m.startsWith('text/')) return 'text'
  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext) || m.includes('zip') || m.includes('compressed')) return 'archive'
  if (m.startsWith('video/') || ['mp4', 'mov', 'avi', 'mkv', 'webm'].includes(ext)) return 'video'
  if (m.startsWith('audio/') || ['mp3', 'wav', 'aac', 'm4a', 'flac'].includes(ext)) return 'audio'
  return 'other'
}

export interface KindMeta {
  label: string
  color: string
  /** true 表示能直接在浏览器里渲染 */
  previewable: boolean
  /** 预览分类，交给 FilePreview 选择渲染器 */
  render: 'image' | 'pdf' | 'sheet' | 'richdoc' | 'slides' | 'text' | 'video' | 'audio' | 'none'
}

const META: Record<FileKind, KindMeta> = {
  image: { label: '图片', color: '#0A84FF', previewable: true, render: 'image' },
  pdf: { label: 'PDF', color: '#FF3B30', previewable: true, render: 'pdf' },
  word: { label: 'Word', color: '#2B6CB0', previewable: true, render: 'richdoc' },
  excel: { label: 'Excel', color: '#1E8E3E', previewable: true, render: 'sheet' },
  ppt: { label: 'PPT', color: '#D9730D', previewable: true, render: 'slides' },
  text: { label: '文本', color: '#6B7280', previewable: true, render: 'text' },
  archive: { label: '压缩包', color: '#8B5CF6', previewable: false, render: 'none' },
  video: { label: '视频', color: '#DB2777', previewable: true, render: 'video' },
  audio: { label: '音频', color: '#0891B2', previewable: true, render: 'audio' },
  other: { label: '文件', color: '#6B7280', previewable: false, render: 'none' },
}

export function metaOf(name = '', mime = ''): KindMeta {
  return META[kindOf(name, mime)]
}

/** 类型图标用的 lucide 名称（受 shims-lucide 白名单约束） */
export function iconOf(name = '', mime = ''): 'FileImage' | 'FileText' | 'FileSpreadsheet' | 'File' | 'Archive' {
  const k = kindOf(name, mime)
  if (k === 'image') return 'FileImage'
  if (k === 'excel') return 'FileSpreadsheet'
  if (k === 'archive') return 'Archive'
  if (k === 'pdf' || k === 'word' || k === 'text' || k === 'ppt') return 'FileText'
  return 'File'
}