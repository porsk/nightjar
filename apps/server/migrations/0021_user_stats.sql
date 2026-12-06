ALTER TABLE "entries" ADD COLUMN "word_count" integer;--> statement-breakpoint
ALTER TABLE "transcripts" ADD COLUMN "word_count" integer;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "last_sign_in_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "photos_user_idx" ON "photos" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "recordings_user_idx" ON "recordings" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "transcripts_user_idx" ON "transcripts" USING btree ("user_id");--> statement-breakpoint
UPDATE "users" SET "last_sign_in_at" = (SELECT max("sessions"."created_at") FROM "sessions" WHERE "sessions"."user_id" = "users"."id");
