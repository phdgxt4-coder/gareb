CREATE TABLE `chat_messages` (
	`id` int AUTO_INCREMENT NOT NULL,
	`room_id` varchar(48) NOT NULL,
	`sender_number` int NOT NULL,
	`kind` enum('text','image') NOT NULL,
	`body` text,
	`image_mime` varchar(32),
	`image_bytes` mediumtext,
	`image_byte_size` int,
	`edited_at` timestamp,
	`reply_to_id` int,
	`reply_to_number` int,
	`reply_preview` text,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `chat_messages_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `chat_participants` (
	`token` varchar(64) NOT NULL,
	`room_id` varchar(48) NOT NULL,
	`guest_number` int NOT NULL,
	`joined_at` timestamp NOT NULL DEFAULT (now()),
	`last_seen_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `chat_participants_token` PRIMARY KEY(`token`)
);
--> statement-breakpoint
CREATE TABLE `chat_rooms` (
	`id` varchar(48) NOT NULL,
	`creator_token` varchar(64),
	`password_salt` varchar(32),
	`password_hash` varchar(128),
	`guest_count` int NOT NULL DEFAULT 0,
	`retention_minutes` int DEFAULT 420,
	`message_count` int NOT NULL DEFAULT 0,
	`image_bytes_total` int NOT NULL DEFAULT 0,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`started_at` timestamp,
	`expires_at` timestamp,
	CONSTRAINT `chat_rooms_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `chat_messages` ADD CONSTRAINT `chat_messages_room_id_chat_rooms_id_fk` FOREIGN KEY (`room_id`) REFERENCES `chat_rooms`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `chat_participants` ADD CONSTRAINT `chat_participants_room_id_chat_rooms_id_fk` FOREIGN KEY (`room_id`) REFERENCES `chat_rooms`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `chat_messages_room_id_idx` ON `chat_messages` (`room_id`,`id`);--> statement-breakpoint
CREATE INDEX `chat_participants_room_idx` ON `chat_participants` (`room_id`);