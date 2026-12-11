declare module 'echarts' {
  export type EChartsOption = any
  export type ECharts = any
  export function init(dom: HTMLElement | null, theme?: string | object, opts?: object): ECharts
  export function use(components: any[]): void
  export function registerTheme(name: string, theme: object): void
  export function registerMap(name: string, geoJson: object, specialAreas?: object): void
  const echarts: any
  export default echarts
}

declare module 'echarts/core' {
  export type ECharts = any
  export function use(components: any[]): void
  export function init(dom: HTMLElement | null, theme?: string | object, opts?: object): any
  const core: any
  export default core
}

declare module 'echarts/charts' {
  export const LineChart: any
  export const BarChart: any
  export const PieChart: any
  const charts: any
  export default charts
}

declare module 'echarts/components' {
  export const GridComponent: any
  export const TooltipComponent: any
  export const LegendComponent: any
  const components: any
  export default components
}

declare module 'echarts/renderers' {
  export const CanvasRenderer: any
  export const SVGRenderer: any
  const renderers: any
  export default renderers
}
