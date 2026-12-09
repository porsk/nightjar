CREATE TABLE "demo_days" (
	"day" date PRIMARY KEY NOT NULL,
	"guests" integer DEFAULT 0 NOT NULL,
	"guests_hu" integer DEFAULT 0 NOT NULL,
	"guests_en" integer DEFAULT 0 NOT NULL,
	"blocked" integer DEFAULT 0 NOT NULL,
	"recordings" integer DEFAULT 0 NOT NULL,
	"text_entries" integer DEFAULT 0 NOT NULL,
	"photos" integer DEFAULT 0 NOT NULL,
	"transcribed_ms" bigint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "guest_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "guest_language" text;--> statement-breakpoint
CREATE INDEX "users_guest_expires_idx" ON "users" USING btree ("guest_expires_at");