CREATE TABLE "do_not_contact" (
	"platform" "platform" NOT NULL,
	"external_id" text NOT NULL,
	"actor" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "do_not_contact_platform_external_id_pk" PRIMARY KEY("platform","external_id")
);
