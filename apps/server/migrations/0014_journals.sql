CREATE TABLE "journals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"emoji" text,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "journals_id_user" UNIQUE("id","user_id")
);
--> statement-breakpoint
ALTER TABLE "journals" ADD CONSTRAINT "journals_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "journals_one_default" ON "journals" USING btree ("user_id") WHERE "journals"."is_default";--> statement-breakpoint
CREATE UNIQUE INDEX "journals_user_name" ON "journals" USING btree ("user_id",lower("name"));--> statement-breakpoint
INSERT INTO "journals" ("user_id", "name", "is_default")
  SELECT "id", CASE "ui_language" WHEN 'hu' THEN 'Napló' ELSE 'Journal' END, true FROM "users";--> statement-breakpoint
ALTER TABLE "entries" ADD COLUMN "journal_id" uuid;--> statement-breakpoint
UPDATE "entries" SET "journal_id" = "journals"."id" FROM "journals"
  WHERE "journals"."user_id" = "entries"."user_id" AND "journals"."is_default";--> statement-breakpoint
ALTER TABLE "entries" ALTER COLUMN "journal_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "entries" ADD CONSTRAINT "entries_journal_owner" FOREIGN KEY ("journal_id","user_id") REFERENCES "public"."journals"("id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "entries_user_journal_date_idx" ON "entries" USING btree ("user_id","journal_id","entry_date" DESC NULLS LAST,"created_at" DESC NULLS LAST,"id");--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "current_journal_id" uuid;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_current_journal" FOREIGN KEY ("current_journal_id","id") REFERENCES "public"."journals"("id","user_id") ON DELETE SET NULL ("current_journal_id") ON UPDATE no action;
