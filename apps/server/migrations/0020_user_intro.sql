ALTER TABLE "users" ADD COLUMN "intro_seen_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "created_by_admin" boolean DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE "users" SET "intro_seen_at" = now();
