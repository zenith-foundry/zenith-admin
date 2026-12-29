ALTER TYPE "public"."miniprogram_subscribe_send_status" ADD VALUE 'pending';--> statement-breakpoint
ALTER TABLE "miniprogram_messages" ADD COLUMN "inbound_key" text;--> statement-breakpoint
ALTER TABLE "miniprogram_subscribe_sends" ADD COLUMN "dispatch_key" text;--> statement-breakpoint
CREATE UNIQUE INDEX "miniprogram_messages_account_inbound_key_uq" ON "miniprogram_messages" USING btree ("account_id","inbound_key");--> statement-breakpoint
CREATE UNIQUE INDEX "miniprogram_subscribe_sends_dispatch_key_uq" ON "miniprogram_subscribe_sends" USING btree ("dispatch_key");