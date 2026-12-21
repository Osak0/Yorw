export const budgetFields = {
  model_calls: [1, 30], paper_model_calls: [1, 30],
  tool_calls: [0, 96], paper_tool_calls: [0, 96],
  history_turns: [0, 20], input_tokens: [4000, 128000], total_input_tokens: [4000, 640000],
  output_tokens: [256, 8192], total_output_tokens: [256, 48000],
} as const

export type BudgetKey = keyof typeof budgetFields
export type BudgetOverrides = Partial<Record<BudgetKey, number>>
export interface BudgetEdit { version: number; overrides: BudgetOverrides }
export interface BudgetSettings extends BudgetEdit { defaults: Record<BudgetKey, number> }
