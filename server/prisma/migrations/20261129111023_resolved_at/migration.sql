-- AlterTable
ALTER TABLE "ticket" ADD COLUMN     "resolvedAt" TIMESTAMP(3);

-- Backfill: existing resolved/closed tickets were last touched around when they
-- were resolved, so updatedAt is the best estimate available.
UPDATE "ticket" SET "resolvedAt" = "updatedAt" WHERE "status" IN ('RESOLVED', 'CLOSED');
