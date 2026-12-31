DROP INDEX "user_events_created_idx";--> statement-breakpoint
DROP INDEX "user_events_tenant_created_type_idx";--> statement-breakpoint
DROP INDEX "ai_messages_created_at_idx";--> statement-breakpoint
CREATE INDEX "user_events_created_idx" ON "user_events" USING btree ("created_at","id");--> statement-breakpoint
CREATE INDEX "user_events_tenant_created_type_idx" ON "user_events" USING btree ("tenant_id","created_at","id","event_type");--> statement-breakpoint
CREATE INDEX "ai_messages_created_at_idx" ON "ai_messages" USING btree ("created_at","id");