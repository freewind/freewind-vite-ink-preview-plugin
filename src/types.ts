import type { ReactElement } from 'react'

export type InkPreviewStory = {
  id: string
  title: string
  render: () => ReactElement
}

export type InkPreviewStoriesModule = {
  stories: InkPreviewStory[]
}

export type InkPreviewFrame = {
  storyId: string
  columns: number
  frame: string
  frameCount: number
  updatedAt: number
  error?: string
}

export type InkPreviewPluginOptions = {
  stories: string
  watch?: string | string[]
  route?: string
  apiRoute?: string
  defaultColumns?: number
}
