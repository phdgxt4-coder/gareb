CREATE TABLE `media_parts` (
	`id` int AUTO_INCREMENT NOT NULL,
	`upload_id` varchar(40) NOT NULL,
	`idx` int NOT NULL,
	`bytes` mediumtext NOT NULL,
	`size` int NOT NULL,
	CONSTRAINT `media_parts_id` PRIMARY KEY(`id`),
	CONSTRAINT `media_parts_upload_idx_unique` UNIQUE(`upload_id`,`idx`)
);
--> statement-breakpoint
CREATE TABLE `upload_sessions` (
	`id` varchar(40) NOT NULL,
	`room_id` varchar(48) NOT NULL,
	`token` varchar(64) NOT NULL,
	`file_name` varchar(180) NOT NULL,
	`mime` varchar(120) NOT NULL,
	`total_size` int NOT NULL,
	`part_count` int NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`completed_at` timestamp,
	CONSTRAINT `upload_sessions_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `chat_messages` ADD `upload_id` varchar(40);--> statement-breakpoint
ALTER TABLE `media_parts` ADD CONSTRAINT `media_parts_upload_id_upload_sessions_id_fk` FOREIGN KEY (`upload_id`) REFERENCES `upload_sessions`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `upload_sessions` ADD CONSTRAINT `upload_sessions_room_id_chat_rooms_id_fk` FOREIGN KEY (`room_id`) REFERENCES `chat_rooms`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `upload_sessions_room_idx` ON `upload_sessions` (`room_id`);