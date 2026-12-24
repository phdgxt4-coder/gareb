CREATE TABLE `room_sequence` (
	`id` int AUTO_INCREMENT NOT NULL,
	CONSTRAINT `room_sequence_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `chat_rooms` ADD `room_number` int NOT NULL;--> statement-breakpoint
ALTER TABLE `chat_rooms` ADD CONSTRAINT `chat_rooms_number_unique` UNIQUE(`room_number`);