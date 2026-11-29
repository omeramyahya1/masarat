// Vite's import suffixes used by the main process (electron-vite handles ?asset)
declare module '*?raw' {
  const content: string
  export default content
}
declare module '*?inline' {
  const url: string
  export default url
}
