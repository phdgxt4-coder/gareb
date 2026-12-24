ALTER TABLE `chat_messages` MODIFY COLUMN `kind` enum('text','image','file') NOT NULL;--> statement-breakpoint
ALTER TABLE `chat_messages` ADD `file_name` varchar(180);