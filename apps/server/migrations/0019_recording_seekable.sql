ALTER TABLE "recordings" ADD COLUMN "seekable" boolean DEFAULT true NOT NULL;--> statement-breakpoint
UPDATE "recordings" SET "seekable" = false WHERE "file_path" LIKE '%.webm';