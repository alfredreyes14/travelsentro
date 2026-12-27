export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  graphql_public: {
    Tables: {
      [_ in never]: never;
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      graphql: {
        Args: { extensions?: Json; operationName?: string; query?: string; variables?: Json };
        Returns: Json;
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
  public: {
    Tables: {
      activity_log: {
        Row: {
          action: string;
          actor_id: string | null;
          actor_name: string | null;
          contact_ids: string[];
          created_at: string;
          details: Json;
          id: number;
        };
        Insert: {
          action: string;
          actor_id?: string | null;
          actor_name?: string | null;
          contact_ids?: string[];
          created_at?: string;
          details?: Json;
          id?: never;
        };
        Update: {
          action?: string;
          actor_id?: string | null;
          actor_name?: string | null;
          contact_ids?: string[];
          created_at?: string;
          details?: Json;
          id?: never;
        };
        Relationships: [];
      };
      booking_terms: {
        Row: {
          content: string;
          id: boolean;
          updated_at: string;
        };
        Insert: {
          content?: string;
          id?: boolean;
          updated_at?: string;
        };
        Update: {
          content?: string;
          id?: boolean;
          updated_at?: string;
        };
        Relationships: [];
      };
      business_costs: {
        Row: {
          amount: number;
          cost_date: string;
          created_at: string;
          created_by: string | null;
          description: string;
          id: string;
          updated_at: string;
          updated_by: string | null;
        };
        Insert: {
          amount: number;
          cost_date: string;
          created_at?: string;
          created_by?: string | null;
          description: string;
          id?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          amount?: number;
          cost_date?: string;
          created_at?: string;
          created_by?: string | null;
          description?: string;
          id?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "business_costs_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "business_costs_updated_by_fkey";
            columns: ["updated_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      contact_documents: {
        Row: {
          contact_id: string;
          content_type: string;
          created_at: string;
          file_name: string;
          id: string;
          kind: string;
          request_id: string | null;
          size_bytes: number;
          storage_key: string;
          uploaded_by: string | null;
          uploaded_by_customer: boolean;
          uploaded_by_name: string | null;
        };
        Insert: {
          contact_id: string;
          content_type: string;
          created_at?: string;
          file_name: string;
          id?: string;
          kind?: string;
          request_id?: string | null;
          size_bytes: number;
          storage_key: string;
          uploaded_by?: string | null;
          uploaded_by_customer?: boolean;
          uploaded_by_name?: string | null;
        };
        Update: {
          contact_id?: string;
          content_type?: string;
          created_at?: string;
          file_name?: string;
          id?: string;
          kind?: string;
          request_id?: string | null;
          size_bytes?: number;
          storage_key?: string;
          uploaded_by?: string | null;
          uploaded_by_customer?: boolean;
          uploaded_by_name?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "contact_documents_contact_id_fkey";
            columns: ["contact_id"];
            isOneToOne: false;
            referencedRelation: "contacts";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "contact_documents_uploaded_by_fkey";
            columns: ["uploaded_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      contact_logs: {
        Row: {
          channel: string;
          contact_id: string;
          contacted_at: string;
          created_at: string;
          id: string;
          logged_by: string | null;
          logged_by_name: string | null;
          note: string | null;
        };
        Insert: {
          channel: string;
          contact_id: string;
          contacted_at?: string;
          created_at?: string;
          id?: string;
          logged_by?: string | null;
          logged_by_name?: string | null;
          note?: string | null;
        };
        Update: {
          channel?: string;
          contact_id?: string;
          contacted_at?: string;
          created_at?: string;
          id?: string;
          logged_by?: string | null;
          logged_by_name?: string | null;
          note?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "contact_logs_contact_id_fkey";
            columns: ["contact_id"];
            isOneToOne: false;
            referencedRelation: "contacts";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "contact_logs_logged_by_fkey";
            columns: ["logged_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      contacts: {
        Row: {
          client_type: string;
          contract_end: string | null;
          contract_start: string | null;
          created_at: string;
          created_by: string | null;
          created_by_name: string | null;
          email: string | null;
          id: string;
          messenger_psid: string | null;
          name: string;
          opted_out: boolean;
          other_emails: Json;
          other_phones: Json;
          phone: string | null;
          quote_suggested_at: string | null;
          rep_name: string | null;
          rep_position: string | null;
          services_availed: string[];
          services_other: string | null;
          stage: string;
          stage_changed_at: string;
          tags: string[];
          trip_end_date: string | null;
          updated_at: string;
          updated_by: string | null;
          updated_by_name: string | null;
        };
        Insert: {
          client_type?: string;
          contract_end?: string | null;
          contract_start?: string | null;
          created_at?: string;
          created_by?: string | null;
          created_by_name?: string | null;
          email?: string | null;
          id?: string;
          messenger_psid?: string | null;
          name: string;
          opted_out?: boolean;
          other_emails?: Json;
          other_phones?: Json;
          phone?: string | null;
          quote_suggested_at?: string | null;
          rep_name?: string | null;
          rep_position?: string | null;
          services_availed?: string[];
          services_other?: string | null;
          stage?: string;
          stage_changed_at?: string;
          tags?: string[];
          trip_end_date?: string | null;
          updated_at?: string;
          updated_by?: string | null;
          updated_by_name?: string | null;
        };
        Update: {
          client_type?: string;
          contract_end?: string | null;
          contract_start?: string | null;
          created_at?: string;
          created_by?: string | null;
          created_by_name?: string | null;
          email?: string | null;
          id?: string;
          messenger_psid?: string | null;
          name?: string;
          opted_out?: boolean;
          other_emails?: Json;
          other_phones?: Json;
          phone?: string | null;
          quote_suggested_at?: string | null;
          rep_name?: string | null;
          rep_position?: string | null;
          services_availed?: string[];
          services_other?: string | null;
          stage?: string;
          stage_changed_at?: string;
          tags?: string[];
          trip_end_date?: string | null;
          updated_at?: string;
          updated_by?: string | null;
          updated_by_name?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "contacts_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "contacts_updated_by_fkey";
            columns: ["updated_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      currency_rates: {
        Row: {
          currency: string;
          php_rate: number;
          updated_at: string;
          updated_by: string | null;
        };
        Insert: {
          currency: string;
          php_rate: number;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          currency?: string;
          php_rate?: number;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "currency_rates_updated_by_fkey";
            columns: ["updated_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      destinations: {
        Row: {
          created_at: string;
          id: string;
          is_active: boolean;
          name: string;
          photo_storage_path: string | null;
          region: string;
          slug: string;
          sort_order: number;
        };
        Insert: {
          created_at?: string;
          id?: string;
          is_active?: boolean;
          name: string;
          photo_storage_path?: string | null;
          region: string;
          slug: string;
          sort_order?: number;
        };
        Update: {
          created_at?: string;
          id?: string;
          is_active?: boolean;
          name?: string;
          photo_storage_path?: string | null;
          region?: string;
          slug?: string;
          sort_order?: number;
        };
        Relationships: [];
      };
      document_requests: {
        Row: {
          contact_id: string;
          created_at: string;
          created_by: string | null;
          created_by_name: string | null;
          disabled_at: string | null;
          expires_at: string;
          id: string;
          token_hash: string;
          upload_count: number;
        };
        Insert: {
          contact_id: string;
          created_at?: string;
          created_by?: string | null;
          created_by_name?: string | null;
          disabled_at?: string | null;
          expires_at: string;
          id?: string;
          token_hash: string;
          upload_count?: number;
        };
        Update: {
          contact_id?: string;
          created_at?: string;
          created_by?: string | null;
          created_by_name?: string | null;
          disabled_at?: string | null;
          expires_at?: string;
          id?: string;
          token_hash?: string;
          upload_count?: number;
        };
        Relationships: [];
      };
      erased_meta_leads: {
        Row: { erased_at: string; leadgen_id_hash: string };
        Insert: { erased_at?: string; leadgen_id_hash: string };
        Update: { erased_at?: string; leadgen_id_hash?: string };
        Relationships: [];
      };
      event_photos: {
        Row: {
          created_at: string;
          display_order: number;
          event_id: string;
          id: string;
          storage_path: string;
        };
        Insert: {
          created_at?: string;
          display_order?: number;
          event_id: string;
          id?: string;
          storage_path: string;
        };
        Update: {
          created_at?: string;
          display_order?: number;
          event_id?: string;
          id?: string;
          storage_path?: string;
        };
        Relationships: [
          {
            foreignKeyName: "event_photos_event_id_fkey";
            columns: ["event_id"];
            isOneToOne: false;
            referencedRelation: "events";
            referencedColumns: ["id"];
          },
        ];
      };
      events: {
        Row: {
          cover_storage_path: string | null;
          created_at: string;
          description: string | null;
          end_date: string | null;
          event_type: string;
          id: string;
          is_featured: boolean;
          is_published: boolean;
          link_url: string | null;
          name: string;
          slug: string;
          start_date: string;
          summary: string | null;
          venue: string;
        };
        Insert: {
          cover_storage_path?: string | null;
          created_at?: string;
          description?: string | null;
          end_date?: string | null;
          event_type: string;
          id?: string;
          is_featured?: boolean;
          is_published?: boolean;
          link_url?: string | null;
          name: string;
          slug: string;
          start_date: string;
          summary?: string | null;
          venue: string;
        };
        Update: {
          cover_storage_path?: string | null;
          created_at?: string;
          description?: string | null;
          end_date?: string | null;
          event_type?: string;
          id?: string;
          is_featured?: boolean;
          is_published?: boolean;
          link_url?: string | null;
          name?: string;
          slug?: string;
          start_date?: string;
          summary?: string | null;
          venue?: string;
        };
        Relationships: [];
      };
      faqs: {
        Row: {
          answer: string;
          created_at: string;
          id: string;
          is_published: boolean;
          question: string;
          sort_order: number;
        };
        Insert: {
          answer: string;
          created_at?: string;
          id?: string;
          is_published?: boolean;
          question: string;
          sort_order?: number;
        };
        Update: {
          answer?: string;
          created_at?: string;
          id?: string;
          is_published?: boolean;
          question?: string;
          sort_order?: number;
        };
        Relationships: [];
      };
      fees: {
        Row: {
          created_at: string;
          default_on: boolean;
          fee_type: string;
          id: string;
          is_active: boolean;
          name: string;
          sort_order: number;
          updated_at: string;
          updated_by: string | null;
          value: number;
        };
        Insert: {
          created_at?: string;
          default_on?: boolean;
          fee_type: string;
          id?: string;
          is_active?: boolean;
          name: string;
          sort_order?: number;
          updated_at?: string;
          updated_by?: string | null;
          value: number;
        };
        Update: {
          created_at?: string;
          default_on?: boolean;
          fee_type?: string;
          id?: string;
          is_active?: boolean;
          name?: string;
          sort_order?: number;
          updated_at?: string;
          updated_by?: string | null;
          value?: number;
        };
        Relationships: [
          {
            foreignKeyName: "fees_updated_by_fkey";
            columns: ["updated_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      hero_slides: {
        Row: {
          created_at: string;
          id: string;
          image_storage_path: string;
          sort_order: number;
        };
        Insert: {
          created_at?: string;
          id?: string;
          image_storage_path: string;
          sort_order?: number;
        };
        Update: {
          created_at?: string;
          id?: string;
          image_storage_path?: string;
          sort_order?: number;
        };
        Relationships: [];
      };
      follow_up_runs: {
        Row: {
          daily_limit: number | null;
          due: number;
          error: string | null;
          failed: number;
          finished_at: string | null;
          id: string;
          sent: number;
          skipped_reason: string | null;
          started_at: string;
          status: string;
        };
        Insert: {
          daily_limit?: number | null;
          due?: number;
          error?: string | null;
          failed?: number;
          finished_at?: string | null;
          id?: string;
          sent?: number;
          skipped_reason?: string | null;
          started_at?: string;
          status?: string;
        };
        Update: {
          daily_limit?: number | null;
          due?: number;
          error?: string | null;
          failed?: number;
          finished_at?: string | null;
          id?: string;
          sent?: number;
          skipped_reason?: string | null;
          started_at?: string;
          status?: string;
        };
        Relationships: [];
      };
      follow_up_settings: {
        Row: { id: boolean; launched_at: string };
        Insert: { id?: boolean; launched_at?: string };
        Update: { id?: boolean; launched_at?: string };
        Relationships: [];
      };
      inquiry_rate_limit_hits: {
        Row: { created_at: string; id: number; request_id: string; visitor_hash: string };
        Insert: { created_at?: string; id?: never; request_id: string; visitor_hash: string };
        Update: { created_at?: string; id?: never; request_id?: string; visitor_hash?: string };
        Relationships: [];
      };
      inquiries: {
        Row: {
          contact_id: string;
          created_at: string;
          id: string;
          external_id: string | null;
          message: string;
          package_id: string | null;
          request_id: string;
          source: string;
          source_details: Json;
        };
        Insert: {
          contact_id: string;
          created_at?: string;
          external_id?: string | null;
          id?: string;
          message: string;
          package_id?: string | null;
          request_id: string;
          source?: string;
          source_details?: Json;
        };
        Update: {
          contact_id?: string;
          created_at?: string;
          external_id?: string | null;
          id?: string;
          message?: string;
          package_id?: string | null;
          request_id?: string;
          source?: string;
          source_details?: Json;
        };
        Relationships: [
          {
            foreignKeyName: "inquiries_contact_id_fkey";
            columns: ["contact_id"];
            isOneToOne: false;
            referencedRelation: "contacts";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "inquiries_package_id_fkey";
            columns: ["package_id"];
            isOneToOne: false;
            referencedRelation: "packages";
            referencedColumns: ["id"];
          },
        ];
      };
      itinerary_days: {
        Row: {
          day_number: number;
          description: string;
          id: string;
          package_id: string;
          title: string;
        };
        Insert: {
          day_number: number;
          description: string;
          id?: string;
          package_id: string;
          title: string;
        };
        Update: {
          day_number?: number;
          description?: string;
          id?: string;
          package_id?: string;
          title?: string;
        };
        Relationships: [
          {
            foreignKeyName: "itinerary_days_package_id_fkey";
            columns: ["package_id"];
            isOneToOne: false;
            referencedRelation: "packages";
            referencedColumns: ["id"];
          },
        ];
      };
      message_clicks: {
        Row: {
          contact_id: string;
          created_at: string;
          id: string;
          message_id: string;
          target: string;
        };
        Insert: {
          contact_id: string;
          created_at?: string;
          id?: string;
          message_id: string;
          target: string;
        };
        Update: {
          contact_id?: string;
          created_at?: string;
          id?: string;
          message_id?: string;
          target?: string;
        };
        Relationships: [
          {
            foreignKeyName: "message_clicks_contact_id_fkey";
            columns: ["contact_id"];
            isOneToOne: false;
            referencedRelation: "contacts";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "message_clicks_message_id_fkey";
            columns: ["message_id"];
            isOneToOne: false;
            referencedRelation: "messages";
            referencedColumns: ["id"];
          },
        ];
      };
      messages: {
        Row: {
          batch_id: string | null;
          body: string;
          channel: string;
          click_count: number;
          contact_id: string;
          created_at: string;
          failure_reason: string | null;
          first_clicked_at: string | null;
          follow_up_sequence: string | null;
          follow_up_step: number | null;
          id: string;
          kind: string;
          last_clicked_at: string | null;
          provider_message_id: string | null;
          sent_by: string | null;
          sent_by_name: string | null;
          status: string;
          subject: string | null;
          tracking_token: string | null;
        };
        Insert: {
          batch_id?: string | null;
          body: string;
          channel: string;
          click_count?: number;
          contact_id: string;
          created_at?: string;
          failure_reason?: string | null;
          first_clicked_at?: string | null;
          follow_up_sequence?: string | null;
          follow_up_step?: number | null;
          id?: string;
          kind?: string;
          last_clicked_at?: string | null;
          provider_message_id?: string | null;
          sent_by?: string | null;
          sent_by_name?: string | null;
          status?: string;
          subject?: string | null;
          tracking_token?: string | null;
        };
        Update: {
          batch_id?: string | null;
          body?: string;
          channel?: string;
          click_count?: number;
          contact_id?: string;
          created_at?: string;
          failure_reason?: string | null;
          first_clicked_at?: string | null;
          follow_up_sequence?: string | null;
          follow_up_step?: number | null;
          id?: string;
          kind?: string;
          last_clicked_at?: string | null;
          provider_message_id?: string | null;
          sent_by?: string | null;
          sent_by_name?: string | null;
          status?: string;
          subject?: string | null;
          tracking_token?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "messages_contact_id_fkey";
            columns: ["contact_id"];
            isOneToOne: false;
            referencedRelation: "contacts";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "messages_sent_by_fkey";
            columns: ["sent_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      meta_lead_sync_runs: {
        Row: {
          added: number;
          error: string | null;
          error_detail: string | null;
          existing: number;
          failed: number;
          finished_at: string | null;
          forms: number | null;
          id: string;
          lead_errors: Json;
          lookback_days: number | null;
          no_contact: number;
          pulled: number;
          started_at: string;
          status: string;
          trigger: string;
          triggered_by: string | null;
          triggered_by_name: string | null;
        };
        Insert: {
          added?: number;
          error?: string | null;
          error_detail?: string | null;
          existing?: number;
          failed?: number;
          finished_at?: string | null;
          forms?: number | null;
          id?: string;
          lead_errors?: Json;
          lookback_days?: number | null;
          no_contact?: number;
          pulled?: number;
          started_at?: string;
          status?: string;
          trigger: string;
          triggered_by?: string | null;
          triggered_by_name?: string | null;
        };
        Update: {
          added?: number;
          error?: string | null;
          error_detail?: string | null;
          existing?: number;
          failed?: number;
          finished_at?: string | null;
          forms?: number | null;
          id?: string;
          lead_errors?: Json;
          lookback_days?: number | null;
          no_contact?: number;
          pulled?: number;
          started_at?: string;
          status?: string;
          trigger?: string;
          triggered_by?: string | null;
          triggered_by_name?: string | null;
        };
        Relationships: [];
      };
      package_inclusions: {
        Row: {
          id: string;
          kind: string;
          label: string;
          package_id: string;
          sort_order: number;
        };
        Insert: {
          id?: string;
          kind: string;
          label: string;
          package_id: string;
          sort_order?: number;
        };
        Update: {
          id?: string;
          kind?: string;
          label?: string;
          package_id?: string;
          sort_order?: number;
        };
        Relationships: [
          {
            foreignKeyName: "package_inclusions_package_id_fkey";
            columns: ["package_id"];
            isOneToOne: false;
            referencedRelation: "packages";
            referencedColumns: ["id"];
          },
        ];
      };
      package_photos: {
        Row: {
          alt_text: string | null;
          display_order: number;
          id: string;
          package_id: string;
          storage_path: string;
        };
        Insert: {
          alt_text?: string | null;
          display_order?: number;
          id?: string;
          package_id: string;
          storage_path: string;
        };
        Update: {
          alt_text?: string | null;
          display_order?: number;
          id?: string;
          package_id?: string;
          storage_path?: string;
        };
        Relationships: [
          {
            foreignKeyName: "package_photos_package_id_fkey";
            columns: ["package_id"];
            isOneToOne: false;
            referencedRelation: "packages";
            referencedColumns: ["id"];
          },
        ];
      };
      package_travel_dates: {
        Row: {
          additional_fee: number | null;
          created_at: string;
          id: string;
          package_id: string;
          travel_date_from: string;
          travel_date_to: string;
        };
        Insert: {
          additional_fee?: number | null;
          created_at?: string;
          id?: string;
          package_id: string;
          travel_date_from: string;
          travel_date_to: string;
        };
        Update: {
          additional_fee?: number | null;
          created_at?: string;
          id?: string;
          package_id?: string;
          travel_date_from?: string;
          travel_date_to?: string;
        };
        Relationships: [
          {
            foreignKeyName: "package_travel_dates_package_id_fkey";
            columns: ["package_id"];
            isOneToOne: false;
            referencedRelation: "packages";
            referencedColumns: ["id"];
          },
        ];
      };
      messenger_stage_phrases: {
        Row: {
          created_at: string;
          created_by_name: string | null;
          id: string;
          phrase: string;
          stage: string;
        };
        Insert: {
          created_at?: string;
          created_by_name?: string | null;
          id?: string;
          phrase: string;
          stage: string;
        };
        Update: {
          created_at?: string;
          created_by_name?: string | null;
          id?: string;
          phrase?: string;
          stage?: string;
        };
        Relationships: [];
      };
      messenger_sync_state: {
        Row: {
          id: boolean;
          last_result: Json | null;
          last_synced_at: string | null;
          updated_at: string;
        };
        Insert: {
          id?: boolean;
          last_result?: Json | null;
          last_synced_at?: string | null;
          updated_at?: string;
        };
        Update: {
          id?: boolean;
          last_result?: Json | null;
          last_synced_at?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      messenger_threads: {
        Row: {
          chat_link: string | null;
          contact_id: string | null;
          contact_keys: string[];
          contact_keys_seen_at: string | null;
          created_at: string;
          ignored_at: string | null;
          last_inbound_at: string | null;
          last_outbound_at: string | null;
          last_snippet: string | null;
          name: string | null;
          pending_stage: string | null;
          psid: string;
        };
        Insert: {
          chat_link?: string | null;
          contact_id?: string | null;
          contact_keys?: string[];
          contact_keys_seen_at?: string | null;
          created_at?: string;
          ignored_at?: string | null;
          last_inbound_at?: string | null;
          last_outbound_at?: string | null;
          last_snippet?: string | null;
          name?: string | null;
          pending_stage?: string | null;
          psid: string;
        };
        Update: {
          chat_link?: string | null;
          contact_id?: string | null;
          contact_keys?: string[];
          contact_keys_seen_at?: string | null;
          created_at?: string;
          ignored_at?: string | null;
          last_inbound_at?: string | null;
          last_outbound_at?: string | null;
          last_snippet?: string | null;
          name?: string | null;
          pending_stage?: string | null;
          psid?: string;
        };
        Relationships: [
          {
            foreignKeyName: "messenger_threads_contact_id_fkey";
            columns: ["contact_id"];
            isOneToOne: false;
            referencedRelation: "contacts";
            referencedColumns: ["id"];
          },
        ];
      };
      meta_outbox: {
        Row: {
          attempts: number;
          claimed_at: string | null;
          contact_id: string;
          created_at: string;
          id: number;
          kind: string;
          last_error: string | null;
          payload: Json;
          sent_at: string | null;
        };
        Insert: {
          attempts?: number;
          claimed_at?: string | null;
          contact_id: string;
          created_at?: string;
          id?: never;
          kind: string;
          last_error?: string | null;
          payload: Json;
          sent_at?: string | null;
        };
        Update: {
          attempts?: number;
          claimed_at?: string | null;
          contact_id?: string;
          created_at?: string;
          id?: never;
          kind?: string;
          last_error?: string | null;
          payload?: Json;
          sent_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "meta_outbox_contact_id_fkey";
            columns: ["contact_id"];
            isOneToOne: false;
            referencedRelation: "contacts";
            referencedColumns: ["id"];
          },
        ];
      };
      packages: {
        Row: {
          created_at: string;
          deleted_at: string | null;
          destination_id: string | null;
          discount_amount: number | null;
          duration_label: string | null;
          id: string;
          is_featured: boolean;
          is_published: boolean;
          name: string;
          price_per_pax: number;
          remarks: string | null;
          slug: string;
          sort_order: number;
        };
        Insert: {
          created_at?: string;
          deleted_at?: string | null;
          destination_id?: string | null;
          discount_amount?: number | null;
          duration_label?: string | null;
          id?: string;
          is_featured?: boolean;
          is_published?: boolean;
          name: string;
          price_per_pax: number;
          remarks?: string | null;
          slug: string;
          sort_order?: number;
        };
        Update: {
          created_at?: string;
          deleted_at?: string | null;
          destination_id?: string | null;
          discount_amount?: number | null;
          duration_label?: string | null;
          id?: string;
          is_featured?: boolean;
          is_published?: boolean;
          name?: string;
          price_per_pax?: number;
          remarks?: string | null;
          slug?: string;
          sort_order?: number;
        };
        Relationships: [
          {
            foreignKeyName: "packages_destination_id_fkey";
            columns: ["destination_id"];
            isOneToOne: false;
            referencedRelation: "destinations";
            referencedColumns: ["id"];
          },
        ];
      };
      partners: {
        Row: {
          created_at: string;
          id: string;
          is_published: boolean;
          link_url: string | null;
          logo_storage_path: string;
          name: string;
          partner_type: string;
          sort_order: number;
        };
        Insert: {
          created_at?: string;
          id?: string;
          is_published?: boolean;
          link_url?: string | null;
          logo_storage_path: string;
          name: string;
          partner_type: string;
          sort_order?: number;
        };
        Update: {
          created_at?: string;
          id?: string;
          is_published?: boolean;
          link_url?: string | null;
          logo_storage_path?: string;
          name?: string;
          partner_type?: string;
          sort_order?: number;
        };
        Relationships: [];
      };
      payment_options: {
        Row: {
          account_name: string | null;
          account_number: string | null;
          created_at: string;
          details: string | null;
          id: string;
          is_active: boolean;
          name: string;
          sort_order: number;
          updated_at: string;
          updated_by: string | null;
        };
        Insert: {
          account_name?: string | null;
          account_number?: string | null;
          created_at?: string;
          details?: string | null;
          id?: string;
          is_active?: boolean;
          name: string;
          sort_order?: number;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          account_name?: string | null;
          account_number?: string | null;
          created_at?: string;
          details?: string | null;
          id?: string;
          is_active?: boolean;
          name?: string;
          sort_order?: number;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "payment_options_updated_by_fkey";
            columns: ["updated_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      privacy_settings: {
        Row: {
          id: boolean;
          last_cleanup_erased_at: string | null;
          lost_lead_retention_months: number | null;
          updated_at: string;
          updated_by_name: string | null;
        };
        Insert: {
          id?: boolean;
          last_cleanup_erased_at?: string | null;
          lost_lead_retention_months?: number | null;
          updated_at?: string;
          updated_by_name?: string | null;
        };
        Update: {
          id?: boolean;
          last_cleanup_erased_at?: string | null;
          lost_lead_retention_months?: number | null;
          updated_at?: string;
          updated_by_name?: string | null;
        };
        Relationships: [];
      };
      profiles: {
        Row: {
          created_at: string;
          email: string;
          id: string;
          is_active: boolean;
          name: string | null;
          permissions: Json;
          role: string;
        };
        Insert: {
          created_at?: string;
          email: string;
          id: string;
          is_active?: boolean;
          name?: string | null;
          permissions?: Json;
          role?: string;
        };
        Update: {
          created_at?: string;
          email?: string;
          id?: string;
          is_active?: boolean;
          name?: string | null;
          permissions?: Json;
          role?: string;
        };
        Relationships: [];
      };
      quotes: {
        Row: {
          bring_items: NonNullable<Json>;
          contact_id: string | null;
          contact_linked_at: string | null;
          contact_linked_by_name: string | null;
          created_at: string;
          created_by: string | null;
          customer_name: string | null;
          discount_amount: number | null;
          duration_label: string;
          exclusions: NonNullable<Json>;
          id: string;
          inclusions: NonNullable<Json>;
          itinerary: NonNullable<Json>;
          price_per_pax: number;
          quote_no: string;
          remarks: string | null;
          source: string;
          source_package_id: string | null;
          title: string;
          travel_dates: NonNullable<Json>;
          updated_at: string;
        };
        Insert: {
          bring_items?: NonNullable<Json>;
          contact_id?: string | null;
          contact_linked_at?: string | null;
          contact_linked_by_name?: string | null;
          created_at?: string;
          created_by?: string | null;
          customer_name?: string | null;
          discount_amount?: number | null;
          duration_label: string;
          exclusions?: NonNullable<Json>;
          id?: string;
          inclusions?: NonNullable<Json>;
          itinerary?: NonNullable<Json>;
          price_per_pax: number;
          quote_no?: string;
          remarks?: string | null;
          source?: string;
          source_package_id?: string | null;
          title: string;
          travel_dates?: NonNullable<Json>;
          updated_at?: string;
        };
        Update: {
          bring_items?: NonNullable<Json>;
          contact_id?: string | null;
          contact_linked_at?: string | null;
          contact_linked_by_name?: string | null;
          created_at?: string;
          created_by?: string | null;
          customer_name?: string | null;
          discount_amount?: number | null;
          duration_label?: string;
          exclusions?: NonNullable<Json>;
          id?: string;
          inclusions?: NonNullable<Json>;
          itinerary?: NonNullable<Json>;
          price_per_pax?: number;
          quote_no?: string;
          remarks?: string | null;
          source?: string;
          source_package_id?: string | null;
          title?: string;
          travel_dates?: NonNullable<Json>;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "quotes_contact_id_fkey";
            columns: ["contact_id"];
            isOneToOne: false;
            referencedRelation: "contacts";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "quotes_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "quotes_source_package_id_fkey";
            columns: ["source_package_id"];
            isOneToOne: false;
            referencedRelation: "packages";
            referencedColumns: ["id"];
          },
        ];
      };
      receipt_moves: {
        Row: {
          from_soa_no: string;
          from_statement_id: string | null;
          id: string;
          moved_at: string;
          moved_by: string | null;
          moved_by_name: string | null;
          receipt_id: string;
          to_soa_no: string;
          to_statement_id: string | null;
        };
        Insert: {
          from_soa_no: string;
          from_statement_id?: string | null;
          id?: string;
          moved_at?: string;
          moved_by?: string | null;
          moved_by_name?: string | null;
          receipt_id: string;
          to_soa_no: string;
          to_statement_id?: string | null;
        };
        Update: {
          from_soa_no?: string;
          from_statement_id?: string | null;
          id?: string;
          moved_at?: string;
          moved_by?: string | null;
          moved_by_name?: string | null;
          receipt_id?: string;
          to_soa_no?: string;
          to_statement_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "receipt_moves_from_statement_id_fkey";
            columns: ["from_statement_id"];
            isOneToOne: false;
            referencedRelation: "statements";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "receipt_moves_moved_by_fkey";
            columns: ["moved_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "receipt_moves_receipt_id_fkey";
            columns: ["receipt_id"];
            isOneToOne: false;
            referencedRelation: "receipts";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "receipt_moves_to_statement_id_fkey";
            columns: ["to_statement_id"];
            isOneToOne: false;
            referencedRelation: "statements";
            referencedColumns: ["id"];
          },
        ];
      };
      receipts: {
        Row: {
          amount: number;
          created_at: string;
          created_by: string | null;
          deleted_at: string | null;
          deleted_by: string | null;
          id: string;
          method: string | null;
          purpose: string | null;
          receipt_date: string;
          receipt_no: string;
          reference: string | null;
          statement_id: string;
          updated_at: string;
        };
        Insert: {
          amount: number;
          created_at?: string;
          created_by?: string | null;
          deleted_at?: string | null;
          deleted_by?: string | null;
          id?: string;
          method?: string | null;
          purpose?: string | null;
          receipt_date?: string;
          receipt_no?: string;
          reference?: string | null;
          statement_id: string;
          updated_at?: string;
        };
        Update: {
          amount?: number;
          created_at?: string;
          created_by?: string | null;
          deleted_at?: string | null;
          deleted_by?: string | null;
          id?: string;
          method?: string | null;
          purpose?: string | null;
          receipt_date?: string;
          receipt_no?: string;
          reference?: string | null;
          statement_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "receipts_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "receipts_statement_id_fkey";
            columns: ["statement_id"];
            isOneToOne: false;
            referencedRelation: "statements";
            referencedColumns: ["id"];
          },
        ];
      };
      statement_contact_changes: {
        Row: {
          changed_at: string;
          changed_by: string | null;
          changed_by_name: string | null;
          from_contact_id: string | null;
          had_from: boolean;
          has_to: boolean;
          id: string;
          statement_id: string;
          to_contact_id: string | null;
        };
        Insert: {
          changed_at?: string;
          changed_by?: string | null;
          changed_by_name?: string | null;
          from_contact_id?: string | null;
          had_from: boolean;
          has_to: boolean;
          id?: string;
          statement_id: string;
          to_contact_id?: string | null;
        };
        Update: {
          changed_at?: string;
          changed_by?: string | null;
          changed_by_name?: string | null;
          from_contact_id?: string | null;
          had_from?: boolean;
          has_to?: boolean;
          id?: string;
          statement_id?: string;
          to_contact_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "statement_contact_changes_changed_by_fkey";
            columns: ["changed_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "statement_contact_changes_from_contact_id_fkey";
            columns: ["from_contact_id"];
            isOneToOne: false;
            referencedRelation: "contacts";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "statement_contact_changes_statement_id_fkey";
            columns: ["statement_id"];
            isOneToOne: false;
            referencedRelation: "statements";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "statement_contact_changes_to_contact_id_fkey";
            columns: ["to_contact_id"];
            isOneToOne: false;
            referencedRelation: "contacts";
            referencedColumns: ["id"];
          },
        ];
      };
      statement_costs: {
        Row: {
          lines: NonNullable<Json>;
          statement_id: string;
          total_cost: number;
          updated_at: string;
          updated_by: string | null;
        };
        Insert: {
          lines?: NonNullable<Json>;
          statement_id: string;
          total_cost?: number;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          lines?: NonNullable<Json>;
          statement_id?: string;
          total_cost?: number;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "statement_costs_statement_id_fkey";
            columns: ["statement_id"];
            isOneToOne: true;
            referencedRelation: "statements";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "statement_costs_updated_by_fkey";
            columns: ["updated_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      statement_emails: {
        Row: {
          created_at: string;
          id: string;
          kind: string;
          provider_message_id: string | null;
          receipt_id: string | null;
          reminder_due_date: string | null;
          reminder_step: string | null;
          sent_by: string | null;
          sent_by_name: string | null;
          sent_to: string;
          statement_id: string;
          status: string;
          subject: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          kind?: string;
          provider_message_id?: string | null;
          receipt_id?: string | null;
          reminder_due_date?: string | null;
          reminder_step?: string | null;
          sent_by?: string | null;
          sent_by_name?: string | null;
          sent_to: string;
          statement_id: string;
          status: string;
          subject: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          kind?: string;
          provider_message_id?: string | null;
          receipt_id?: string | null;
          reminder_due_date?: string | null;
          reminder_step?: string | null;
          sent_by?: string | null;
          sent_by_name?: string | null;
          sent_to?: string;
          statement_id?: string;
          status?: string;
          subject?: string;
        };
        Relationships: [
          {
            foreignKeyName: "statement_emails_receipt_id_fkey";
            columns: ["receipt_id"];
            isOneToOne: false;
            referencedRelation: "receipts";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "statement_emails_sent_by_fkey";
            columns: ["sent_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "statement_emails_statement_id_fkey";
            columns: ["statement_id"];
            isOneToOne: false;
            referencedRelation: "statements";
            referencedColumns: ["id"];
          },
        ];
      };
      statements: {
        Row: {
          amount_paid: number;
          balance: number;
          bill_to_details: string | null;
          bill_to_name: string;
          cancel_reason: string | null;
          cancelled_at: string | null;
          cancelled_by: string | null;
          confirmed_at: string | null;
          confirmed_by: string | null;
          contact_id: string | null;
          created_at: string;
          created_by: string | null;
          deleted_at: string | null;
          deleted_by: string | null;
          discount_amount: number;
          discounts: NonNullable<Json>;
          due_date: string | null;
          file_content_type: string | null;
          file_name: string | null;
          file_size_bytes: number | null;
          file_storage_key: string | null;
          id: string;
          installments: NonNullable<Json>;
          issue_date: string;
          kind: string;
          line_items: NonNullable<Json>;
          next_due_date: string | null;
          original_no: string | null;
          package_id: string | null;
          pax: number | null;
          payment_terms: string | null;
          quote_id: string | null;
          remarks: string | null;
          reminders_paused: boolean;
          description: string | null;
          service_charge: number;
          service_other: string | null;
          service_type: string | null;
          soa_no: string;
          status: string;
          subtotal_amount: number;
          fee_amount: number;
          fees: Json;
          tax_amount: number;
          taxes: NonNullable<Json>;
          total_amount: number;
          travel_end: string | null;
          travel_start: string | null;
          updated_at: string;
        };
        Insert: {
          amount_paid?: number;
          balance?: never;
          bill_to_details?: string | null;
          bill_to_name: string;
          cancel_reason?: string | null;
          cancelled_at?: string | null;
          cancelled_by?: string | null;
          confirmed_at?: string | null;
          confirmed_by?: string | null;
          contact_id?: string | null;
          created_at?: string;
          created_by?: string | null;
          deleted_at?: string | null;
          deleted_by?: string | null;
          discount_amount?: number;
          discounts?: NonNullable<Json>;
          due_date?: string | null;
          file_content_type?: string | null;
          file_name?: string | null;
          file_size_bytes?: number | null;
          file_storage_key?: string | null;
          id?: string;
          installments?: NonNullable<Json>;
          issue_date?: string;
          kind?: string;
          line_items?: NonNullable<Json>;
          next_due_date?: string | null;
          original_no?: string | null;
          package_id?: string | null;
          pax?: number | null;
          payment_terms?: string | null;
          quote_id?: string | null;
          remarks?: string | null;
          reminders_paused?: boolean;
          description?: string | null;
          service_charge?: number;
          service_other?: string | null;
          service_type?: string | null;
          soa_no?: string;
          status?: string;
          subtotal_amount?: number;
          fee_amount?: number;
          fees?: Json;
          tax_amount?: number;
          taxes?: NonNullable<Json>;
          total_amount?: number;
          travel_end?: string | null;
          travel_start?: string | null;
          updated_at?: string;
        };
        Update: {
          amount_paid?: number;
          balance?: never;
          bill_to_details?: string | null;
          bill_to_name?: string;
          cancel_reason?: string | null;
          cancelled_at?: string | null;
          cancelled_by?: string | null;
          confirmed_at?: string | null;
          confirmed_by?: string | null;
          contact_id?: string | null;
          created_at?: string;
          created_by?: string | null;
          deleted_at?: string | null;
          deleted_by?: string | null;
          discount_amount?: number;
          discounts?: NonNullable<Json>;
          due_date?: string | null;
          file_content_type?: string | null;
          file_name?: string | null;
          file_size_bytes?: number | null;
          file_storage_key?: string | null;
          id?: string;
          installments?: NonNullable<Json>;
          issue_date?: string;
          kind?: string;
          line_items?: NonNullable<Json>;
          next_due_date?: string | null;
          original_no?: string | null;
          package_id?: string | null;
          pax?: number | null;
          payment_terms?: string | null;
          quote_id?: string | null;
          remarks?: string | null;
          reminders_paused?: boolean;
          description?: string | null;
          service_charge?: number;
          service_other?: string | null;
          service_type?: string | null;
          soa_no?: string;
          status?: string;
          subtotal_amount?: number;
          fee_amount?: number;
          fees?: Json;
          tax_amount?: number;
          taxes?: NonNullable<Json>;
          total_amount?: number;
          travel_end?: string | null;
          travel_start?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "statements_contact_id_fkey";
            columns: ["contact_id"];
            isOneToOne: false;
            referencedRelation: "contacts";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "statements_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "statements_package_id_fkey";
            columns: ["package_id"];
            isOneToOne: false;
            referencedRelation: "packages";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "statements_quote_id_fkey";
            columns: ["quote_id"];
            isOneToOne: false;
            referencedRelation: "quotes";
            referencedColumns: ["id"];
          },
        ];
      };
      taxes: {
        Row: {
          created_at: string;
          default_on: boolean;
          id: string;
          is_active: boolean;
          name: string;
          rate: number;
          sort_order: number;
          updated_at: string;
          updated_by: string | null;
        };
        Insert: {
          created_at?: string;
          default_on?: boolean;
          id?: string;
          is_active?: boolean;
          name: string;
          rate: number;
          sort_order?: number;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          created_at?: string;
          default_on?: boolean;
          id?: string;
          is_active?: boolean;
          name?: string;
          rate?: number;
          sort_order?: number;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "taxes_updated_by_fkey";
            columns: ["updated_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      testimonials: {
        Row: {
          created_at: string;
          customer_name: string;
          id: string;
          photo_storage_paths: string[];
          quote: string;
          rating: number;
          sort_order: number;
        };
        Insert: {
          created_at?: string;
          customer_name: string;
          id?: string;
          photo_storage_paths?: string[];
          quote: string;
          rating: number;
          sort_order?: number;
        };
        Update: {
          created_at?: string;
          customer_name?: string;
          id?: string;
          photo_storage_paths?: string[];
          quote?: string;
          rating?: number;
          sort_order?: number;
        };
        Relationships: [];
      };
      upsell_items: {
        Row: {
          created_at: string;
          id: string;
          package_id: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          package_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          package_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "upsell_items_package_id_fkey";
            columns: ["package_id"];
            isOneToOne: true;
            referencedRelation: "packages";
            referencedColumns: ["id"];
          },
        ];
      };
      value_props: {
        Row: {
          created_at: string;
          description: string;
          id: string;
          sort_order: number;
          title: string;
        };
        Insert: {
          created_at?: string;
          description: string;
          id?: string;
          sort_order?: number;
          title: string;
        };
        Update: {
          created_at?: string;
          description?: string;
          id?: string;
          sort_order?: number;
          title?: string;
        };
        Relationships: [];
      };
      voucher_emails: {
        Row: {
          created_at: string;
          id: string;
          provider_message_id: string | null;
          sent_by_name: string | null;
          sent_to: string;
          status: string;
          subject: string;
          voucher_id: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          provider_message_id?: string | null;
          sent_by_name?: string | null;
          sent_to: string;
          status: string;
          subject: string;
          voucher_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          provider_message_id?: string | null;
          sent_by_name?: string | null;
          sent_to?: string;
          status?: string;
          subject?: string;
          voucher_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "voucher_emails_voucher_id_fkey";
            columns: ["voucher_id"];
            isOneToOne: false;
            referencedRelation: "vouchers";
            referencedColumns: ["id"];
          },
        ];
      };
      voucher_partners: {
        Row: {
          created_at: string;
          id: string;
          name: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          name: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          name?: string;
        };
        Relationships: [];
      };
      visa_services: {
        Row: {
          country: string;
          created_at: string;
          description: string | null;
          id: string;
          is_published: boolean;
          photo_storage_path: string | null;
          price: number | null;
          processing_time: string | null;
          requirements: string | null;
          slug: string;
          sort_order: number;
          updated_at: string;
        };
        Insert: {
          country: string;
          created_at?: string;
          description?: string | null;
          id?: string;
          is_published?: boolean;
          photo_storage_path?: string | null;
          price?: number | null;
          processing_time?: string | null;
          requirements?: string | null;
          slug?: string;
          sort_order?: number;
          updated_at?: string;
        };
        Update: {
          country?: string;
          created_at?: string;
          description?: string | null;
          id?: string;
          is_published?: boolean;
          photo_storage_path?: string | null;
          price?: number | null;
          processing_time?: string | null;
          requirements?: string | null;
          slug?: string;
          sort_order?: number;
          updated_at?: string;
        };
        Relationships: [];
      };
      voucher_templates: {
        Row: {
          back_content_type: string | null;
          back_image_height: number | null;
          back_image_width: number | null;
          back_storage_key: string | null;
          content_type: string;
          created_at: string;
          created_by_name: string | null;
          fields: Json;
          id: string;
          image_height: number;
          image_width: number;
          is_archived: boolean;
          name: string;
          storage_key: string;
          updated_at: string;
          width_mm: number;
        };
        Insert: {
          back_content_type?: string | null;
          back_image_height?: number | null;
          back_image_width?: number | null;
          back_storage_key?: string | null;
          content_type: string;
          created_at?: string;
          created_by_name?: string | null;
          fields?: Json;
          id?: string;
          image_height: number;
          image_width: number;
          is_archived?: boolean;
          name: string;
          storage_key: string;
          updated_at?: string;
          width_mm: number;
        };
        Update: {
          back_content_type?: string | null;
          back_image_height?: number | null;
          back_image_width?: number | null;
          back_storage_key?: string | null;
          content_type?: string;
          created_at?: string;
          created_by_name?: string | null;
          fields?: Json;
          id?: string;
          image_height?: number;
          image_width?: number;
          is_archived?: boolean;
          name?: string;
          storage_key?: string;
          updated_at?: string;
          width_mm?: number;
        };
        Relationships: [];
      };
      vouchers: {
        Row: {
          archived_at: string | null;
          batch_id: string | null;
          code: string | null;
          contact_id: string | null;
          created_at: string;
          expires_at: string | null;
          id: string;
          image_storage_path: string | null;
          partner_id: string | null;
          redeemed_at: string | null;
          status: string;
          template_id: string | null;
          title: string;
          type: string;
          value_label: string;
          voucher_no: string;
        };
        Insert: {
          archived_at?: string | null;
          batch_id?: string | null;
          code?: string | null;
          contact_id?: string | null;
          created_at?: string;
          expires_at?: string | null;
          id?: string;
          image_storage_path?: string | null;
          partner_id?: string | null;
          redeemed_at?: string | null;
          status?: string;
          template_id?: string | null;
          title: string;
          type: string;
          value_label: string;
          voucher_no?: string;
        };
        Update: {
          archived_at?: string | null;
          batch_id?: string | null;
          code?: string | null;
          contact_id?: string | null;
          created_at?: string;
          expires_at?: string | null;
          id?: string;
          image_storage_path?: string | null;
          partner_id?: string | null;
          redeemed_at?: string | null;
          status?: string;
          template_id?: string | null;
          title?: string;
          type?: string;
          value_label?: string;
          voucher_no?: string;
        };
        Relationships: [
          {
            foreignKeyName: "vouchers_contact_id_fkey";
            columns: ["contact_id"];
            isOneToOne: false;
            referencedRelation: "contacts";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "vouchers_partner_id_fkey";
            columns: ["partner_id"];
            isOneToOne: false;
            referencedRelation: "voucher_partners";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "vouchers_template_id_fkey";
            columns: ["template_id"];
            isOneToOne: false;
            referencedRelation: "voucher_templates";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Views: {
      contact_last_activity: {
        Row: {
          contact_id: string | null;
          last_contacted_at: string | null;
          last_inquiry_at: string | null;
        };
        Relationships: [];
      };
      follow_up_log: {
        Row: {
          channel: string;
          click_count: number;
          contact_id: string;
          contact_name: string | null;
          created_at: string;
          failure_reason: string | null;
          follow_up_sequence: string | null;
          follow_up_step: number | null;
          id: string;
          last_follow_up_at: string;
          sent_by: string | null;
          sent_by_name: string | null;
          status: string;
          subject: string | null;
        };
        Relationships: [];
      };
      follow_up_progress: {
        Row: {
          clicked: boolean;
          contact_id: string;
          failed_count: number;
          last_sent_at: string | null;
          sent_count: number;
          sequence: string;
        };
        Relationships: [];
      };
    };
    Functions: {
      add_lead_from_chat: { Args: { p_psid: string }; Returns: string | null };
      apply_inbox_stage: { Args: { p_psid: string; p_stage: string }; Returns: string | null };
      business_costs_by_range: {
        Args: { p_bucket: string; p_from: string; p_to: string };
        Returns: { bucket_start: string; total: number }[];
      };
      check_inquiry_rate_limit: {
        Args: { p_limit: number; p_request_id: string; p_visitor_hash: string; p_window_seconds: number };
        Returns: boolean;
      };
      claim_meta_outbox: {
        Args: { p_limit: number };
        Returns: Database["public"]["Tables"]["meta_outbox"]["Row"][];
      };
      contact_last_soa_email_at: { Args: { p_contact_id: string }; Returns: string | null };
      contacts_with_details: {
        Args: { p_emails: string[]; p_phone_keys: string[] };
        Returns: { contact_id: string; created_at: string; matched_on: string }[];
      };
      erase_contact: { Args: { p_contact_id: string }; Returns: Json };
      erase_contact_as: {
        Args: { p_action: string; p_actor_id: string | null; p_actor_name: string | null; p_contact_id: string };
        Returns: Json;
      };
      find_duplicate_contact: {
        Args: { p_emails: string[]; p_exclude?: string | null; p_phones: string[] };
        Returns: { contact_id: string; matched_on: string }[];
      };
      forget_old_chat_contact_keys: { Args: Record<PropertyKey, never>; Returns: number };
      get_notification_recipients: {
        Args: Record<PropertyKey, never>;
        Returns: {
          email: string;
        }[];
      };
      sales_dashboard: { Args: { p_from: string; p_to: string }; Returns: Json };
      sales_trend: {
        Args: { p_months?: number };
        Returns: {
          bookings: number;
          collected: number;
          costs: number;
          month: string;
          net_sales: number;
          profit: number;
          with_cost: number;
        }[];
      };
      sales_trend_by_range: {
        Args: { p_bucket: string; p_from: string; p_to: string };
        Returns: {
          bookings: number;
          bucket_end: string;
          bucket_start: string;
          collected: number;
          costs: number;
          net_sales: number;
          outstanding: number;
          overdue: number;
          overdue_count: number;
          profit: number;
          with_cost: number;
        }[];
      };
      has_module_permission: {
        Args: { action: string; module: string; uid: string };
        Returns: boolean;
      };
      is_admin: { Args: { uid: string }; Returns: boolean };
      leads_trend_by_range: {
        Args: { p_bucket: string; p_from: string; p_to: string };
        Returns: { bucket_start: string; leads: number }[];
      };
      list_expired_travel_documents: {
        Args: { p_days?: number; p_limit?: number };
        Returns: { contact_id: string; id: string; storage_key: string }[];
      };
      list_cleanup_candidates: { Args: { p_limit?: number; p_months: number }; Returns: string[] };
      link_messenger_by_token: {
        Args: { p_psid: string; p_token: string };
        Returns: { contact_id: string; package_name: string | null }[];
      };
      link_messenger_thread: { Args: { p_contact_id: string; p_psid: string }; Returns: boolean };
      list_contact_tags: { Args: Record<PropertyKey, never>; Returns: string[] };
      list_due_messenger_follow_ups: {
        Args: { p_gap_days: number[]; p_window_days?: number };
        Returns: {
          chat_link: string | null;
          contact_id: string;
          last_inbound_at: string;
          name: string;
          next_step: number;
          package_name: string | null;
          sequence: string;
        }[];
      };
      list_due_follow_ups: {
        Args: {
          p_backlog_days?: number;
          p_gap_days: number[];
          p_limit: number;
          p_max_lead_age_days: number;
        };
        Returns: {
          contact_id: string;
          email: string;
          name: string;
          next_step: number;
          package_name: string | null;
          sequence: string;
        }[];
      };
      emails_sent_last_day: { Args: Record<PropertyKey, never>; Returns: number };
      mark_follow_ups_sent: { Args: { p_message_ids: string[] }; Returns: undefined };
      log_activity: {
        Args: { p_action: string; p_contact_ids: string[]; p_details?: Json };
        Returns: undefined;
      };
      phone_key: { Args: { p_phone: string }; Returns: string | null };
      use_document_request: { Args: { p_max: number; p_request_id: string }; Returns: boolean };
      record_follow_up_click: {
        Args: { p_target: string; p_token: string };
        Returns: {
          channel: string;
          contact_name: string;
          package_slug: string | null;
        }[];
      };
      record_inquiry: {
        Args: {
          p_email: string;
          p_message: string;
          p_name: string;
          p_package_id?: string;
          p_phone: string;
          p_request_id: string;
        };
        Returns: {
          contact_id: string;
          inquiry_id: string;
          is_new: boolean;
        }[];
      };
      record_meta_lead: {
        Args: {
          p_created_at?: string | null;
          p_details?: Json;
          p_email: string | null;
          p_leadgen_id: string;
          p_message: string | null;
          p_name: string | null;
          p_phone: string | null;
        };
        Returns: {
          /** Both null when the lead's customer was erased (skipped). */
          contact_id: string | null;
          inquiry_id: string | null;
          is_new: boolean;
        }[];
      };
      record_messenger_inbound: {
        Args: {
          p_chat_link?: string | null;
          p_emails: string[];
          p_name: string | null;
          p_phone_keys: string[];
          p_psid: string;
          p_sent_at?: string;
          p_snippet: string;
        };
        Returns: { contact_id: string | null; linked_now: boolean; moved_to: string | null }[];
      };
      record_messenger_staff_message: {
        Args: {
          p_chat_link?: string | null;
          p_has_image?: boolean;
          p_name: string | null;
          p_psid: string;
          p_sent_at?: string;
          p_text: string;
        };
        Returns: string | null;
      };
      set_messenger_thread_ignored: { Args: { p_ignored: boolean; p_psid: string }; Returns: undefined };
      set_contact_opted_out: { Args: { p_contact_id: string }; Returns: undefined };
      unlink_messenger_thread: { Args: { p_contact_id: string }; Returns: undefined };
      write_package_children: {
        Args: { p_inclusions: Json; p_itinerary: Json; p_package_id: string; p_travel_dates: Json };
        Returns: undefined;
      };
      voucher_issue_details: {
        Args: { p_voucher_id: string };
        Returns: { is_assigned: boolean; is_emailed: boolean; is_on_soa: boolean; is_redeemed: boolean }[];
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {},
  },
} as const;
