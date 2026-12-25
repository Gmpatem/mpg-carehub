import { z } from 'zod'

export const issueResolvePayloadSchema = z
  .object({
    issue_id: z.uuid(),
    resolved: z.boolean(),
  })
  .strict()

export type IssueResolvePayload = z.infer<typeof issueResolvePayloadSchema>
