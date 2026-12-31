CREATE INDEX "ai_messages_siblings_idx" ON "ai_messages" USING btree ("conversation_id","parent_id","role","id");--> statement-breakpoint
ALTER TABLE "ai_messages" ADD CONSTRAINT "ai_messages_conversation_message" UNIQUE("conversation_id","id");--> statement-breakpoint
ALTER TABLE "ai_messages" ADD CONSTRAINT "ai_messages_parent_in_conversation" FOREIGN KEY ("conversation_id","parent_id") REFERENCES "public"."ai_messages"("conversation_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_messages" ADD CONSTRAINT "ai_messages_parent_precedes_child" CHECK ("ai_messages"."parent_id" < "ai_messages"."id");
