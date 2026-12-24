ALTER TABLE `chat_messages` ADD `edited_at` timestamp;--> statement-breakpoint
ALTER TABLE `chat_messages` ADD `reply_to_id` int;--> statement-breakpoint
ALTER TABLE `chat_messages` ADD `reply_to_number` int;--> statement-breakpoint
ALTER TABLE `chat_messages` ADD `reply_preview` text;--> statement-breakpoint
ALTER TABLE `chat_rooms` ADD `retention_minutes` int DEFAULT 420;