/**
 * 人民币金额大写
 * 用于结算书、报价单等正式单据：1234.56 → 壹仟贰佰叁拾肆元伍角陆分
 */
const DIGITS = [...'零壹贰叁肆伍陆柒捌玖']
const UNIT = ['', '拾', '佰', '仟'] as const
const BIG = ['', '万', '亿', '万亿'] as const

/** 四位一节（0–9999），前导零不输出，中间零只补一个 */
function sectionToCn(sec: number): string {
  let out = ''
  let pendingZero = false
  const s = String(sec).padStart(4, '0')
  for (let i = 0; i < 4; i++) {
    const d = s.charCodeAt(i) - 48
    const w = 3 - i
    if (d === 0) {
      if (out) pendingZero = true
      continue
    }
    if (pendingZero) {
      out += '零'
      pendingZero = false
    }
    out += (DIGITS[d] ?? '') + (UNIT[w] ?? '')
  }
  return out
}

export function rmbUpper(input: number): string {
  if (!Number.isFinite(input)) return '—'
  const negative = input < 0
  const value = Math.round(Math.abs(input) * 100) / 100

  const intPart = Math.floor(value)
  const frac = Math.round((value - intPart) * 100)
  const jiao = Math.floor(frac / 10)
  const fen = frac % 10

  let intCn = ''
  if (intPart > 0) {
    const secs: number[] = []
    let n = intPart
    while (n > 0) {
      secs.push(n % 10000)
      n = Math.floor(n / 10000)
    }
    for (let i = secs.length - 1; i >= 0; i--) {
      const sec = secs[i] ?? 0
      if (sec === 0) continue
      /* 跨节补零：本节不足千位且前面已有内容 */
      if (intCn && sec < 1000) intCn += '零'
      intCn += sectionToCn(sec) + (BIG[i] ?? '')
    }
  }

  let decCn = ''
  if (jiao > 0) decCn += (DIGITS[jiao] ?? '') + '角'
  if (fen > 0) {
    if (jiao === 0 && intPart > 0) decCn += '零'
    decCn += (DIGITS[fen] ?? '') + '分'
  }

  /* 不足一元时不写「元」：伍角、伍分，而不是「元伍角」 */
  const text = intPart > 0 ? (decCn ? `${intCn}元${decCn}` : `${intCn}元整`) : decCn || '零元整'
  return (negative && value > 0 ? '负' : '') + text
}