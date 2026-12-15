/** Status of the built-in design-preview HTTP server (main process → renderer). */
export interface DesignPreviewStatus {
  running: boolean
  port: number
  url: string
  fileCount: number
  error?: string
}
