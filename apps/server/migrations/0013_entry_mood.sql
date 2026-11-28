ALTER TABLE "entries" ADD COLUMN "mood" smallint;--> statement-breakpoint
ALTER TABLE "entries" ADD CONSTRAINT "entries_mood_range" CHECK ("entries"."mood" between 1 and 5);