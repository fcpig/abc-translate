import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { DEFAULT_LOCAL_MODELS } from '@/lib/modelDisplay'

interface SummaryModelState {
  modelId: string
  setModelId: (modelId: string) => void
}

export const useSummaryModelStore = create<SummaryModelState>()(
  persist(
    (set) => ({
      modelId: DEFAULT_LOCAL_MODELS.summary,
      setModelId: (modelId) => set({ modelId }),
    }),
    { name: 'voxminutes-summary-model' },
  ),
)
