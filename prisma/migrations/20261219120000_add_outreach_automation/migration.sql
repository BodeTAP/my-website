CREATE TYPE "OutreachStage" AS ENUM ('QUEUED', 'OPENER_SENT', 'CONVERSING', 'READY', 'STOPPED');

ALTER TABLE "leads"
  ADD COLUMN "outreachStage" "OutreachStage",
  ADD COLUMN "outreachFacts" JSONB,
  ADD COLUMN "outreachNote" TEXT,
  ADD COLUMN "autoReplyCount" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "lead_messages" (
  "id" TEXT NOT NULL,
  "leadId" TEXT NOT NULL,
  "direction" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "lead_messages_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "lead_messages_leadId_createdAt_idx" ON "lead_messages"("leadId", "createdAt");
CREATE INDEX "lead_messages_direction_kind_createdAt_idx" ON "lead_messages"("direction", "kind", "createdAt");

ALTER TABLE "lead_messages"
  ADD CONSTRAINT "lead_messages_leadId_fkey"
  FOREIGN KEY ("leadId") REFERENCES "leads"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
