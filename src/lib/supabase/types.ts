export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: '14.5'
  }
  graphql_public: {
    Tables: {
      [_ in never]: never
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      graphql: {
        Args: {
          extensions?: Json
          operationName?: string
          query?: string
          variables?: Json
        }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
  public: {
    Tables: {
      activity_log: {
        Row: {
          actor_role: string
          actor_user_id: string | null
          booking_id: string | null
          created_at: string
          customer_id: string | null
          detail: Json
          event: string
          id: string
          reason: string | null
          subject_id: string
          subject_type: string
          tenant_id: string
        }
        Insert: {
          actor_role: string
          actor_user_id?: string | null
          booking_id?: string | null
          created_at?: string
          customer_id?: string | null
          detail?: Json
          event: string
          id?: string
          reason?: string | null
          subject_id: string
          subject_type: string
          tenant_id: string
        }
        Update: {
          actor_role?: string
          actor_user_id?: string | null
          booking_id?: string | null
          created_at?: string
          customer_id?: string | null
          detail?: Json
          event?: string
          id?: string
          reason?: string | null
          subject_id?: string
          subject_type?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'activity_log_booking_id_fkey'
            columns: ['booking_id']
            isOneToOne: false
            referencedRelation: 'bookings'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'activity_log_customer_id_fkey'
            columns: ['customer_id']
            isOneToOne: false
            referencedRelation: 'customers'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'activity_log_tenant_id_fkey'
            columns: ['tenant_id']
            isOneToOne: false
            referencedRelation: 'tenants'
            referencedColumns: ['id']
          },
        ]
      }
      availability_slots: {
        Row: {
          created_at: string
          end_at: string
          extended_properties: Json | null
          formed_at: string | null
          id: string
          member_id: string
          recurring_rule_id: string | null
          service_id: string
          start_at: string
          status: string
          tenant_id: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          end_at: string
          extended_properties?: Json | null
          formed_at?: string | null
          id?: string
          member_id: string
          recurring_rule_id?: string | null
          service_id: string
          start_at: string
          status?: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          end_at?: string
          extended_properties?: Json | null
          formed_at?: string | null
          id?: string
          member_id?: string
          recurring_rule_id?: string | null
          service_id?: string
          start_at?: string
          status?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'availability_slots_member_id_fkey'
            columns: ['member_id']
            isOneToOne: false
            referencedRelation: 'tenant_members'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'availability_slots_recurring_rule_fk'
            columns: ['recurring_rule_id']
            isOneToOne: false
            referencedRelation: 'recurring_rules'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'availability_slots_service_id_fkey'
            columns: ['service_id']
            isOneToOne: false
            referencedRelation: 'services'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'availability_slots_tenant_id_fkey'
            columns: ['tenant_id']
            isOneToOne: false
            referencedRelation: 'tenants'
            referencedColumns: ['id']
          },
        ]
      }
      availability_template_assignments: {
        Row: {
          created_at: string
          effective_from: string
          id: string
          member_id: string
          template_id: string
        }
        Insert: {
          created_at?: string
          effective_from: string
          id?: string
          member_id: string
          template_id: string
        }
        Update: {
          created_at?: string
          effective_from?: string
          id?: string
          member_id?: string
          template_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'availability_template_assignments_member_id_fkey'
            columns: ['member_id']
            isOneToOne: false
            referencedRelation: 'tenant_members'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'availability_template_assignments_template_id_fkey'
            columns: ['template_id']
            isOneToOne: false
            referencedRelation: 'availability_templates'
            referencedColumns: ['id']
          },
        ]
      }
      availability_template_windows: {
        Row: {
          end_time: string
          id: string
          start_time: string
          template_id: string
          weekday: number
        }
        Insert: {
          end_time: string
          id?: string
          start_time: string
          template_id: string
          weekday: number
        }
        Update: {
          end_time?: string
          id?: string
          start_time?: string
          template_id?: string
          weekday?: number
        }
        Relationships: [
          {
            foreignKeyName: 'availability_template_windows_template_id_fkey'
            columns: ['template_id']
            isOneToOne: false
            referencedRelation: 'availability_templates'
            referencedColumns: ['id']
          },
        ]
      }
      availability_templates: {
        Row: {
          created_at: string
          id: string
          member_id: string
          name: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          id?: string
          member_id: string
          name: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          member_id?: string
          name?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'availability_templates_member_id_fkey'
            columns: ['member_id']
            isOneToOne: false
            referencedRelation: 'tenant_members'
            referencedColumns: ['id']
          },
        ]
      }
      bookings: {
        Row: {
          cancel_actor_role: string | null
          cancel_category: string | null
          cancel_deadline_at: string | null
          cancel_reason: string | null
          cancelled_at: string | null
          cancelled_by: string | null
          checked_in_at: string | null
          checked_in_by: string | null
          class_disposition: string | null
          created_at: string
          customer_id: string
          customer_notes: string | null
          extended_properties: Json | null
          id: string
          leave_source: string | null
          purchase_id: string
          rescheduled_from_booking_id: string | null
          service_id: string
          slot_id: string
          status: string
          tenant_id: string
          tenant_notes: string | null
          updated_at: string
        }
        Insert: {
          cancel_actor_role?: string | null
          cancel_category?: string | null
          cancel_deadline_at?: string | null
          cancel_reason?: string | null
          cancelled_at?: string | null
          cancelled_by?: string | null
          checked_in_at?: string | null
          checked_in_by?: string | null
          class_disposition?: string | null
          created_at?: string
          customer_id: string
          customer_notes?: string | null
          extended_properties?: Json | null
          id?: string
          leave_source?: string | null
          purchase_id: string
          rescheduled_from_booking_id?: string | null
          service_id: string
          slot_id: string
          status?: string
          tenant_id: string
          tenant_notes?: string | null
          updated_at?: string
        }
        Update: {
          cancel_actor_role?: string | null
          cancel_category?: string | null
          cancel_deadline_at?: string | null
          cancel_reason?: string | null
          cancelled_at?: string | null
          cancelled_by?: string | null
          checked_in_at?: string | null
          checked_in_by?: string | null
          class_disposition?: string | null
          created_at?: string
          customer_id?: string
          customer_notes?: string | null
          extended_properties?: Json | null
          id?: string
          leave_source?: string | null
          purchase_id?: string
          rescheduled_from_booking_id?: string | null
          service_id?: string
          slot_id?: string
          status?: string
          tenant_id?: string
          tenant_notes?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'bookings_customer_id_fkey'
            columns: ['customer_id']
            isOneToOne: false
            referencedRelation: 'customers'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'bookings_purchase_id_fkey'
            columns: ['purchase_id']
            isOneToOne: false
            referencedRelation: 'customer_purchases'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'bookings_rescheduled_from_booking_id_fkey'
            columns: ['rescheduled_from_booking_id']
            isOneToOne: false
            referencedRelation: 'bookings'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'bookings_service_id_fkey'
            columns: ['service_id']
            isOneToOne: false
            referencedRelation: 'services'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'bookings_slot_id_fkey'
            columns: ['slot_id']
            isOneToOne: false
            referencedRelation: 'availability_slots'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'bookings_tenant_id_fkey'
            columns: ['tenant_id']
            isOneToOne: false
            referencedRelation: 'tenants'
            referencedColumns: ['id']
          },
        ]
      }
      class_ledger: {
        Row: {
          actor_user_id: string | null
          booking_id: string | null
          created_at: string
          delta: number
          id: string
          purchase_id: string
          reason_code: string
        }
        Insert: {
          actor_user_id?: string | null
          booking_id?: string | null
          created_at?: string
          delta: number
          id?: string
          purchase_id: string
          reason_code: string
        }
        Update: {
          actor_user_id?: string | null
          booking_id?: string | null
          created_at?: string
          delta?: number
          id?: string
          purchase_id?: string
          reason_code?: string
        }
        Relationships: [
          {
            foreignKeyName: 'class_ledger_booking_id_fkey'
            columns: ['booking_id']
            isOneToOne: false
            referencedRelation: 'bookings'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'class_ledger_purchase_id_fkey'
            columns: ['purchase_id']
            isOneToOne: false
            referencedRelation: 'customer_purchases'
            referencedColumns: ['id']
          },
        ]
      }
      customer_purchases: {
        Row: {
          approval_status: string
          approved_at: string | null
          approved_by: string | null
          classes_total: number
          classes_used: number
          created_at: string
          customer_id: string
          expires_at: string | null
          id: string
          origin: string
          package_id: string | null
          payment_self_reported: string
          receipt_note: string | null
          rejected_reason: string | null
          service_id: string
          source_booking_id: string | null
          tenant_id: string
        }
        Insert: {
          approval_status?: string
          approved_at?: string | null
          approved_by?: string | null
          classes_total: number
          classes_used?: number
          created_at?: string
          customer_id: string
          expires_at?: string | null
          id?: string
          origin?: string
          package_id?: string | null
          payment_self_reported: string
          receipt_note?: string | null
          rejected_reason?: string | null
          service_id: string
          source_booking_id?: string | null
          tenant_id: string
        }
        Update: {
          approval_status?: string
          approved_at?: string | null
          approved_by?: string | null
          classes_total?: number
          classes_used?: number
          created_at?: string
          customer_id?: string
          expires_at?: string | null
          id?: string
          origin?: string
          package_id?: string | null
          payment_self_reported?: string
          receipt_note?: string | null
          rejected_reason?: string | null
          service_id?: string
          source_booking_id?: string | null
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'customer_purchases_customer_id_fkey'
            columns: ['customer_id']
            isOneToOne: false
            referencedRelation: 'customers'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'customer_purchases_package_id_fkey'
            columns: ['package_id']
            isOneToOne: false
            referencedRelation: 'service_packages'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'customer_purchases_service_id_fkey'
            columns: ['service_id']
            isOneToOne: false
            referencedRelation: 'services'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'customer_purchases_source_booking_id_fkey'
            columns: ['source_booking_id']
            isOneToOne: false
            referencedRelation: 'bookings'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'customer_purchases_tenant_id_fkey'
            columns: ['tenant_id']
            isOneToOne: false
            referencedRelation: 'tenants'
            referencedColumns: ['id']
          },
        ]
      }
      customers: {
        Row: {
          created_at: string
          display_name: string | null
          id: string
          phone: string | null
        }
        Insert: {
          created_at?: string
          display_name?: string | null
          id: string
          phone?: string | null
        }
        Update: {
          created_at?: string
          display_name?: string | null
          id?: string
          phone?: string | null
        }
        Relationships: []
      }
      event_lookup_attempts: {
        Row: {
          created_at: string
          event_id: string
          id: number
          source_hash: string
          tenant_id: string
        }
        Insert: {
          created_at?: string
          event_id: string
          id?: never
          source_hash: string
          tenant_id: string
        }
        Update: {
          created_at?: string
          event_id?: string
          id?: never
          source_hash?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'event_lookup_attempts_event_id_fkey'
            columns: ['event_id']
            isOneToOne: false
            referencedRelation: 'events'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'event_lookup_attempts_tenant_id_fkey'
            columns: ['tenant_id']
            isOneToOne: false
            referencedRelation: 'tenants'
            referencedColumns: ['id']
          },
        ]
      }
      event_questions: {
        Row: {
          allow_other: boolean
          created_at: string
          display_order: number
          event_id: string
          help_text: string
          id: string
          is_active: boolean
          is_required: boolean
          kind: string
          label: string
          options: Json
          settings: Json
          tenant_id: string
          updated_at: string
        }
        Insert: {
          allow_other?: boolean
          created_at?: string
          display_order?: number
          event_id: string
          help_text?: string
          id?: string
          is_active?: boolean
          is_required?: boolean
          kind: string
          label: string
          options?: Json
          settings?: Json
          tenant_id: string
          updated_at?: string
        }
        Update: {
          allow_other?: boolean
          created_at?: string
          display_order?: number
          event_id?: string
          help_text?: string
          id?: string
          is_active?: boolean
          is_required?: boolean
          kind?: string
          label?: string
          options?: Json
          settings?: Json
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'event_questions_event_id_fkey'
            columns: ['event_id']
            isOneToOne: false
            referencedRelation: 'events'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'event_questions_tenant_id_fkey'
            columns: ['tenant_id']
            isOneToOne: false
            referencedRelation: 'tenants'
            referencedColumns: ['id']
          },
        ]
      }
      event_signups: {
        Row: {
          access_token: string
          amount: number
          answers: Json
          cancel_reason: string | null
          cancelled_at: string | null
          cancelled_by: string | null
          cancelled_by_user_id: string | null
          created_at: string
          event_id: string
          headcount: number
          hold_expires_at: string | null
          id: string
          name: string
          paid_at: string | null
          paid_by: string | null
          payment_method: string
          phone: string
          promoted_at: string | null
          promoted_by: string | null
          refund_marked_at: string | null
          refund_marked_by: string | null
          refund_state: string | null
          signup_no: number
          source_hash: string | null
          status: string
          status_before_paid: string | null
          tenant_id: string
          transfer_last5: string | null
          transfer_reported_at: string | null
          updated_at: string
        }
        Insert: {
          access_token?: string
          amount: number
          answers?: Json
          cancel_reason?: string | null
          cancelled_at?: string | null
          cancelled_by?: string | null
          cancelled_by_user_id?: string | null
          created_at?: string
          event_id: string
          headcount?: number
          hold_expires_at?: string | null
          id?: string
          name: string
          paid_at?: string | null
          paid_by?: string | null
          payment_method: string
          phone: string
          promoted_at?: string | null
          promoted_by?: string | null
          refund_marked_at?: string | null
          refund_marked_by?: string | null
          refund_state?: string | null
          signup_no: number
          source_hash?: string | null
          status: string
          status_before_paid?: string | null
          tenant_id: string
          transfer_last5?: string | null
          transfer_reported_at?: string | null
          updated_at?: string
        }
        Update: {
          access_token?: string
          amount?: number
          answers?: Json
          cancel_reason?: string | null
          cancelled_at?: string | null
          cancelled_by?: string | null
          cancelled_by_user_id?: string | null
          created_at?: string
          event_id?: string
          headcount?: number
          hold_expires_at?: string | null
          id?: string
          name?: string
          paid_at?: string | null
          paid_by?: string | null
          payment_method?: string
          phone?: string
          promoted_at?: string | null
          promoted_by?: string | null
          refund_marked_at?: string | null
          refund_marked_by?: string | null
          refund_state?: string | null
          signup_no?: number
          source_hash?: string | null
          status?: string
          status_before_paid?: string | null
          tenant_id?: string
          transfer_last5?: string | null
          transfer_reported_at?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'event_signups_event_id_fkey'
            columns: ['event_id']
            isOneToOne: false
            referencedRelation: 'events'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'event_signups_tenant_id_fkey'
            columns: ['tenant_id']
            isOneToOne: false
            referencedRelation: 'tenants'
            referencedColumns: ['id']
          },
        ]
      }
      events: {
        Row: {
          cancel_reason: string | null
          cancelled_at: string | null
          capacity: number
          code: string
          created_at: string
          created_by: string | null
          description: string
          end_at: string
          fee: number
          host_member_ids: string[]
          id: string
          location: string
          max_per_signup: number
          no_refund_days: number
          notify_new_signup: boolean
          payment_method: string
          purge_summary: Json | null
          refund_note: string
          signup_close_at: string | null
          signup_prefix: string
          signups_purged_at: string | null
          start_at: string
          status: string
          tenant_id: string
          time_changed_at: string | null
          title: string
          transfer_hold_hours: number
          updated_at: string
          waitlist_enabled: boolean
        }
        Insert: {
          cancel_reason?: string | null
          cancelled_at?: string | null
          capacity?: number
          code?: string
          created_at?: string
          created_by?: string | null
          description?: string
          end_at: string
          fee?: number
          host_member_ids?: string[]
          id?: string
          location?: string
          max_per_signup?: number
          no_refund_days?: number
          notify_new_signup?: boolean
          payment_method?: string
          purge_summary?: Json | null
          refund_note?: string
          signup_close_at?: string | null
          signup_prefix?: string
          signups_purged_at?: string | null
          start_at: string
          status?: string
          tenant_id: string
          time_changed_at?: string | null
          title: string
          transfer_hold_hours?: number
          updated_at?: string
          waitlist_enabled?: boolean
        }
        Update: {
          cancel_reason?: string | null
          cancelled_at?: string | null
          capacity?: number
          code?: string
          created_at?: string
          created_by?: string | null
          description?: string
          end_at?: string
          fee?: number
          host_member_ids?: string[]
          id?: string
          location?: string
          max_per_signup?: number
          no_refund_days?: number
          notify_new_signup?: boolean
          payment_method?: string
          purge_summary?: Json | null
          refund_note?: string
          signup_close_at?: string | null
          signup_prefix?: string
          signups_purged_at?: string | null
          start_at?: string
          status?: string
          tenant_id?: string
          time_changed_at?: string | null
          title?: string
          transfer_hold_hours?: number
          updated_at?: string
          waitlist_enabled?: boolean
        }
        Relationships: [
          {
            foreignKeyName: 'events_tenant_id_fkey'
            columns: ['tenant_id']
            isOneToOne: false
            referencedRelation: 'tenants'
            referencedColumns: ['id']
          },
        ]
      }
      leave_requests: {
        Row: {
          booking_id: string
          created_at: string
          customer_id: string
          handle_note: string | null
          handled_at: string | null
          handled_by: string | null
          handled_by_system: boolean
          id: string
          reason: string
          requested_slot_id: string | null
          status: string
          tenant_id: string
        }
        Insert: {
          booking_id: string
          created_at?: string
          customer_id: string
          handle_note?: string | null
          handled_at?: string | null
          handled_by?: string | null
          handled_by_system?: boolean
          id?: string
          reason: string
          requested_slot_id?: string | null
          status?: string
          tenant_id: string
        }
        Update: {
          booking_id?: string
          created_at?: string
          customer_id?: string
          handle_note?: string | null
          handled_at?: string | null
          handled_by?: string | null
          handled_by_system?: boolean
          id?: string
          reason?: string
          requested_slot_id?: string | null
          status?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'leave_requests_booking_id_fkey'
            columns: ['booking_id']
            isOneToOne: false
            referencedRelation: 'bookings'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'leave_requests_customer_id_fkey'
            columns: ['customer_id']
            isOneToOne: false
            referencedRelation: 'customers'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'leave_requests_requested_slot_id_fkey'
            columns: ['requested_slot_id']
            isOneToOne: false
            referencedRelation: 'availability_slots'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'leave_requests_tenant_id_fkey'
            columns: ['tenant_id']
            isOneToOne: false
            referencedRelation: 'tenants'
            referencedColumns: ['id']
          },
        ]
      }
      notification_log: {
        Row: {
          body: string | null
          channel: string
          error_message: string | null
          id: string
          read_at: string | null
          related_id: string | null
          scheduled_for: string | null
          sent_at: string
          status: string
          title: string | null
          type: string
          url: string | null
          user_id: string
        }
        Insert: {
          body?: string | null
          channel?: string
          error_message?: string | null
          id?: string
          read_at?: string | null
          related_id?: string | null
          scheduled_for?: string | null
          sent_at?: string
          status: string
          title?: string | null
          type: string
          url?: string | null
          user_id: string
        }
        Update: {
          body?: string | null
          channel?: string
          error_message?: string | null
          id?: string
          read_at?: string | null
          related_id?: string | null
          scheduled_for?: string | null
          sent_at?: string
          status?: string
          title?: string | null
          type?: string
          url?: string | null
          user_id?: string
        }
        Relationships: []
      }
      notification_preferences: {
        Row: {
          booking_status_changes_enabled: boolean
          channels: Json
          daily_reminder_enabled: boolean
          daily_reminder_hour: number
          pre_event_enabled: boolean
          pre_event_minutes: number[]
          quiet_hours_end: string | null
          quiet_hours_start: string | null
          updated_at: string
          user_id: string
          weekly_summary_enabled: boolean
        }
        Insert: {
          booking_status_changes_enabled?: boolean
          channels?: Json
          daily_reminder_enabled?: boolean
          daily_reminder_hour?: number
          pre_event_enabled?: boolean
          pre_event_minutes?: number[]
          quiet_hours_end?: string | null
          quiet_hours_start?: string | null
          updated_at?: string
          user_id: string
          weekly_summary_enabled?: boolean
        }
        Update: {
          booking_status_changes_enabled?: boolean
          channels?: Json
          daily_reminder_enabled?: boolean
          daily_reminder_hour?: number
          pre_event_enabled?: boolean
          pre_event_minutes?: number[]
          quiet_hours_end?: string | null
          quiet_hours_start?: string | null
          updated_at?: string
          user_id?: string
          weekly_summary_enabled?: boolean
        }
        Relationships: []
      }
      platform_settings: {
        Row: {
          key: string
          updated_at: string
          value: Json
        }
        Insert: {
          key: string
          updated_at?: string
          value: Json
        }
        Update: {
          key?: string
          updated_at?: string
          value?: Json
        }
        Relationships: []
      }
      platform_admins: {
        Row: {
          created_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          user_id?: string
        }
        Relationships: []
      }
      push_subscriptions: {
        Row: {
          auth: string
          created_at: string
          endpoint: string
          id: string
          last_used_at: string
          p256dh: string
          user_agent: string | null
          user_id: string
        }
        Insert: {
          auth: string
          created_at?: string
          endpoint: string
          id?: string
          last_used_at?: string
          p256dh: string
          user_agent?: string | null
          user_id: string
        }
        Update: {
          auth?: string
          created_at?: string
          endpoint?: string
          id?: string
          last_used_at?: string
          p256dh?: string
          user_agent?: string | null
          user_id?: string
        }
        Relationships: []
      }
      recurring_rules: {
        Row: {
          by_month_day: number | null
          by_weekday: number[] | null
          created_at: string
          end_condition: string
          end_count: number | null
          end_time: string
          end_until: string | null
          freq: string
          id: string
          interval_n: number
          is_active: boolean
          member_id: string
          service_id: string
          start_date: string
          start_time: string
          tenant_id: string
        }
        Insert: {
          by_month_day?: number | null
          by_weekday?: number[] | null
          created_at?: string
          end_condition: string
          end_count?: number | null
          end_time: string
          end_until?: string | null
          freq: string
          id?: string
          interval_n?: number
          is_active?: boolean
          member_id: string
          service_id: string
          start_date: string
          start_time: string
          tenant_id: string
        }
        Update: {
          by_month_day?: number | null
          by_weekday?: number[] | null
          created_at?: string
          end_condition?: string
          end_count?: number | null
          end_time?: string
          end_until?: string | null
          freq?: string
          id?: string
          interval_n?: number
          is_active?: boolean
          member_id?: string
          service_id?: string
          start_date?: string
          start_time?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'recurring_rules_member_id_fkey'
            columns: ['member_id']
            isOneToOne: false
            referencedRelation: 'tenant_members'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'recurring_rules_service_id_fkey'
            columns: ['service_id']
            isOneToOne: false
            referencedRelation: 'services'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'recurring_rules_tenant_id_fkey'
            columns: ['tenant_id']
            isOneToOne: false
            referencedRelation: 'tenants'
            referencedColumns: ['id']
          },
        ]
      }
      service_packages: {
        Row: {
          class_count: number
          created_at: string
          expires_in_days: number | null
          id: string
          is_active: boolean
          is_popular: boolean
          name: string
          price: number
          service_id: string
          tenant_id: string
          updated_at: string
        }
        Insert: {
          class_count: number
          created_at?: string
          expires_in_days?: number | null
          id?: string
          is_active?: boolean
          is_popular?: boolean
          name: string
          price: number
          service_id: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          class_count?: number
          created_at?: string
          expires_in_days?: number | null
          id?: string
          is_active?: boolean
          is_popular?: boolean
          name?: string
          price?: number
          service_id?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'service_packages_service_id_fkey'
            columns: ['service_id']
            isOneToOne: false
            referencedRelation: 'services'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'service_packages_tenant_id_fkey'
            columns: ['tenant_id']
            isOneToOne: false
            referencedRelation: 'tenants'
            referencedColumns: ['id']
          },
        ]
      }
      services: {
        Row: {
          cancel_deadline_hours: number
          created_at: string
          description: string | null
          display_order: number
          duration_minutes: number
          extended_properties: Json | null
          id: string
          is_active: boolean
          max_capacity: number
          min_attendance: number
          name: string
          price: number | null
          tenant_id: string
          updated_at: string
        }
        Insert: {
          cancel_deadline_hours?: number
          created_at?: string
          description?: string | null
          display_order?: number
          duration_minutes: number
          extended_properties?: Json | null
          id?: string
          is_active?: boolean
          max_capacity?: number
          min_attendance?: number
          name: string
          price?: number | null
          tenant_id: string
          updated_at?: string
        }
        Update: {
          cancel_deadline_hours?: number
          created_at?: string
          description?: string | null
          display_order?: number
          duration_minutes?: number
          extended_properties?: Json | null
          id?: string
          is_active?: boolean
          max_capacity?: number
          min_attendance?: number
          name?: string
          price?: number | null
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'services_tenant_id_fkey'
            columns: ['tenant_id']
            isOneToOne: false
            referencedRelation: 'tenants'
            referencedColumns: ['id']
          },
        ]
      }
      tenant_customers: {
        Row: {
          created_at: string
          customer_id: string
          id: string
          is_blocked: boolean
          tenant_id: string
          tenant_notes: string | null
        }
        Insert: {
          created_at?: string
          customer_id: string
          id?: string
          is_blocked?: boolean
          tenant_id: string
          tenant_notes?: string | null
        }
        Update: {
          created_at?: string
          customer_id?: string
          id?: string
          is_blocked?: boolean
          tenant_id?: string
          tenant_notes?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'tenant_customers_customer_id_fkey'
            columns: ['customer_id']
            isOneToOne: false
            referencedRelation: 'customers'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'tenant_customers_tenant_id_fkey'
            columns: ['tenant_id']
            isOneToOne: false
            referencedRelation: 'tenants'
            referencedColumns: ['id']
          },
        ]
      }
      tenant_members: {
        Row: {
          created_at: string
          display_name: string | null
          id: string
          invite_expires_at: string | null
          invite_token: string | null
          invited_email: string | null
          parent_member_id: string | null
          role: string
          status: string
          tenant_id: string
          user_id: string | null
        }
        Insert: {
          created_at?: string
          display_name?: string | null
          id?: string
          invite_expires_at?: string | null
          invite_token?: string | null
          invited_email?: string | null
          parent_member_id?: string | null
          role: string
          status?: string
          tenant_id: string
          user_id?: string | null
        }
        Update: {
          created_at?: string
          display_name?: string | null
          id?: string
          invite_expires_at?: string | null
          invite_token?: string | null
          invited_email?: string | null
          parent_member_id?: string | null
          role?: string
          status?: string
          tenant_id?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'tenant_members_parent_member_id_fkey'
            columns: ['parent_member_id']
            isOneToOne: false
            referencedRelation: 'tenant_members'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'tenant_members_tenant_id_fkey'
            columns: ['tenant_id']
            isOneToOne: false
            referencedRelation: 'tenants'
            referencedColumns: ['id']
          },
        ]
      }
      tenant_payment_settings: {
        Row: {
          account_name: string
          account_number: string
          bank_code: string
          bank_name: string
          tenant_id: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          account_name: string
          account_number: string
          bank_code: string
          bank_name: string
          tenant_id: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          account_name?: string
          account_number?: string
          bank_code?: string
          bank_name?: string
          tenant_id?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'tenant_payment_settings_tenant_id_fkey'
            columns: ['tenant_id']
            isOneToOne: true
            referencedRelation: 'tenants'
            referencedColumns: ['id']
          },
        ]
      }
      tenant_photos: {
        Row: {
          caption: string | null
          created_at: string
          display_order: number
          id: string
          storage_path: string
          tenant_id: string
        }
        Insert: {
          caption?: string | null
          created_at?: string
          display_order?: number
          id?: string
          storage_path: string
          tenant_id: string
        }
        Update: {
          caption?: string | null
          created_at?: string
          display_order?: number
          id?: string
          storage_path?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'tenant_photos_tenant_id_fkey'
            columns: ['tenant_id']
            isOneToOne: false
            referencedRelation: 'tenants'
            referencedColumns: ['id']
          },
        ]
      }
      tenants: {
        Row: {
          avatar_url: string | null
          bio_html: string | null
          checkin_reminder_minutes: number | null
          city: string | null
          contact_email: string | null
          contact_line_id: string | null
          contact_note: string | null
          contact_phone: string | null
          created_at: string
          description: string | null
          established_year: number | null
          id: string
          intro_video_url: string | null
          name: string
          slug: string
          status: string
          updated_at: string
          years_exp: number | null
        }
        Insert: {
          avatar_url?: string | null
          bio_html?: string | null
          checkin_reminder_minutes?: number | null
          city?: string | null
          contact_email?: string | null
          contact_line_id?: string | null
          contact_note?: string | null
          contact_phone?: string | null
          created_at?: string
          description?: string | null
          established_year?: number | null
          id?: string
          intro_video_url?: string | null
          name: string
          slug: string
          status?: string
          updated_at?: string
          years_exp?: number | null
        }
        Update: {
          avatar_url?: string | null
          bio_html?: string | null
          checkin_reminder_minutes?: number | null
          city?: string | null
          contact_email?: string | null
          contact_line_id?: string | null
          contact_note?: string | null
          contact_phone?: string | null
          created_at?: string
          description?: string | null
          established_year?: number | null
          id?: string
          intro_video_url?: string | null
          name?: string
          slug?: string
          status?: string
          updated_at?: string
          years_exp?: number | null
        }
        Relationships: []
      }
      unavailable_events: {
        Row: {
          created_at: string
          end_at: string
          id: string
          member_id: string
          reason: string | null
          start_at: string
        }
        Insert: {
          created_at?: string
          end_at: string
          id?: string
          member_id: string
          reason?: string | null
          start_at: string
        }
        Update: {
          created_at?: string
          end_at?: string
          id?: string
          member_id?: string
          reason?: string | null
          start_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'unavailable_events_member_id_fkey'
            columns: ['member_id']
            isOneToOne: false
            referencedRelation: 'tenant_members'
            referencedColumns: ['id']
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      auto_cancel_group_slot: {
        Args: { p_slot_id: string }
        Returns: {
          affected_customer_id: string
          affected_member_user_id: string
          service_name: string
          slot_start_at: string
        }[]
      }
      auto_cancel_unformed_slots: {
        Args: never
        Returns: {
          affected_customer_id: string
          affected_member_user_id: string
          service_name: string
          slot_id: string
          slot_start_at: string
        }[]
      }
      book_slot_atomic: {
        Args: {
          p_customer_id: string
          p_customer_notes?: string
          p_slot_id: string
        }
        Returns: {
          cancel_actor_role: string | null
          cancel_category: string | null
          cancel_deadline_at: string | null
          cancel_reason: string | null
          cancelled_at: string | null
          cancelled_by: string | null
          checked_in_at: string | null
          checked_in_by: string | null
          class_disposition: string | null
          created_at: string
          customer_id: string
          customer_notes: string | null
          extended_properties: Json | null
          id: string
          leave_source: string | null
          purchase_id: string
          rescheduled_from_booking_id: string | null
          service_id: string
          slot_id: string
          status: string
          tenant_id: string
          tenant_notes: string | null
          updated_at: string
        }
        SetofOptions: {
          from: '*'
          to: 'bookings'
          isOneToOne: true
          isSetofReturn: false
        }
      }
      book_with_purchase: {
        Args: {
          p_customer_id: string
          p_customer_notes?: string
          p_purchase_id?: string
          p_slot_id: string
        }
        // 20261203100200 起回傳 booking_status、slot_formed（原 auto_confirmed 已移除，學員端已換掉呼叫處）。
        // 正式庫執行該檔之前這兩欄讀不到，所以標成可能沒有。
        Returns: {
          booking_id: string
          booking_status?: string
          slot_formed?: boolean
        }[]
      }
      cancel_booking: {
        Args: { p_booking_id: string; p_reason?: string }
        Returns: {
          cancel_actor_role: string | null
          cancel_category: string | null
          cancel_deadline_at: string | null
          cancel_reason: string | null
          cancelled_at: string | null
          cancelled_by: string | null
          checked_in_at: string | null
          checked_in_by: string | null
          class_disposition: string | null
          created_at: string
          customer_id: string
          customer_notes: string | null
          extended_properties: Json | null
          id: string
          leave_source: string | null
          purchase_id: string
          rescheduled_from_booking_id: string | null
          service_id: string
          slot_id: string
          status: string
          tenant_id: string
          tenant_notes: string | null
          updated_at: string
        }
        SetofOptions: {
          from: '*'
          to: 'bookings'
          isOneToOne: true
          isSetofReturn: false
        }
      }
      checkin_booking: {
        Args: { p_booking_id: string }
        Returns: {
          booking_id: string
          checked_in_at: string
        }[]
      }
      close_slot: {
        Args: { p_reason?: string; p_slot_id: string }
        Returns: {
          cancelled_booking_id: string
          cancelled_customer_id: string
        }[]
      }
      confirm_booking: {
        Args: { p_booking_id: string }
        Returns: {
          cancel_actor_role: string | null
          cancel_category: string | null
          cancel_deadline_at: string | null
          cancel_reason: string | null
          cancelled_at: string | null
          cancelled_by: string | null
          checked_in_at: string | null
          checked_in_by: string | null
          class_disposition: string | null
          created_at: string
          customer_id: string
          customer_notes: string | null
          extended_properties: Json | null
          id: string
          leave_source: string | null
          purchase_id: string
          rescheduled_from_booking_id: string | null
          service_id: string
          slot_id: string
          status: string
          tenant_id: string
          tenant_notes: string | null
          updated_at: string
        }
        SetofOptions: {
          from: '*'
          to: 'bookings'
          isOneToOne: true
          isSetofReturn: false
        }
      }
      current_user_owner_tenant_ids: { Args: never; Returns: string[] }
      current_user_tenant_ids: { Args: never; Returns: string[] }
      event_cancel: {
        Args: { p_event_id: string; p_reason: string }
        Returns: Json
      }
      event_seats_taken: { Args: { p_event_id: string }; Returns: number }
      event_seats_taken_for_member: { Args: { p_event_id: string }; Returns: number }
      event_signup_cancel_self: {
        Args: { p_access_token: string }
        Returns: Json
      }
      event_signup_create: {
        Args: {
          p_allow_waitlist: boolean
          p_answers: Json
          p_event_id: string
          p_headcount: number
          p_name: string
          p_phone: string
          p_source_hash: string
        }
        Returns: string
      }
      event_signup_find: {
        Args: {
          p_event_id: string
          p_name: string
          p_phone: string
          p_source_hash: string
        }
        Returns: string | null
      }
      event_signup_get: { Args: { p_access_token: string }; Returns: Json }
      event_signup_report_transfer: {
        Args: { p_access_token: string; p_last5: string }
        Returns: Json
      }
      event_signup_set_paid: {
        Args: { p_force?: boolean; p_paid: boolean; p_signup_id: string }
        Returns: Json
      }
      event_signup_tenant_action: {
        Args: {
          p_action: string
          p_force?: boolean
          p_reason: string
          p_signup_id: string
        }
        Returns: Json
      }
      event_signups_refresh: { Args: { p_event_id: string }; Returns: number }
      expire_leave_requests: {
        Args: never
        Returns: {
          request_booking_id: string
          request_customer_id: string
          request_id: string
        }[]
      }
      is_own_slot_booking: { Args: { p_booking_id: string }; Returns: boolean }
      is_platform_admin: { Args: never; Returns: boolean }
      late_cancel_booking: {
        Args: { p_booking_id: string; p_reason: string }
        Returns: {
          cancel_actor_role: string | null
          cancel_category: string | null
          cancel_deadline_at: string | null
          cancel_reason: string | null
          cancelled_at: string | null
          cancelled_by: string | null
          checked_in_at: string | null
          checked_in_by: string | null
          class_disposition: string | null
          created_at: string
          customer_id: string
          customer_notes: string | null
          extended_properties: Json | null
          id: string
          leave_source: string | null
          purchase_id: string
          rescheduled_from_booking_id: string | null
          service_id: string
          slot_id: string
          status: string
          tenant_id: string
          tenant_notes: string | null
          updated_at: string
        }
        SetofOptions: {
          from: '*'
          to: 'bookings'
          isOneToOne: true
          isSetofReturn: false
        }
      }
      leave_requests_due_reminder: {
        Args: never
        Returns: {
          request_booking_id: string
          request_customer_id: string
          request_id: string
        }[]
      }
      mark_no_show_bookings: { Args: { p_lookback?: unknown }; Returns: number }
      public_bookable_slots: {
        Args: {
          p_from: string
          p_service_id: string
          p_tenant_id: string
          p_to: string
        }
        Returns: {
          end_at: string
          id: string
          max_capacity: number
          start_at: string
          taken: number
        }[]
      }
      reschedule_booking: {
        Args: {
          p_new_slot_id: string
          p_old_booking_id: string
          p_reason?: string
        }
        Returns: {
          cancel_actor_role: string | null
          cancel_category: string | null
          cancel_deadline_at: string | null
          cancel_reason: string | null
          cancelled_at: string | null
          cancelled_by: string | null
          checked_in_at: string | null
          checked_in_by: string | null
          class_disposition: string | null
          created_at: string
          customer_id: string
          customer_notes: string | null
          extended_properties: Json | null
          id: string
          leave_source: string | null
          purchase_id: string
          rescheduled_from_booking_id: string | null
          service_id: string
          slot_id: string
          status: string
          tenant_id: string
          tenant_notes: string | null
          updated_at: string
        }
        SetofOptions: {
          from: '*'
          to: 'bookings'
          isOneToOne: true
          isSetofReturn: false
        }
      }
      resolve_leave_request: {
        Args: { p_decision: string; p_note?: string; p_request_id: string }
        Returns: {
          booking_id: string
          created_at: string
          customer_id: string
          handle_note: string | null
          handled_at: string | null
          handled_by: string | null
          handled_by_system: boolean
          id: string
          reason: string
          requested_slot_id: string | null
          status: string
          tenant_id: string
        }
        SetofOptions: {
          from: '*'
          to: 'leave_requests'
          isOneToOne: true
          isSetofReturn: false
        }
      }
      slot_blocked_by_event: { Args: { p_slot_id: string }; Returns: boolean }
      slot_formation_info: {
        Args: { p_slot_id: string }
        // formed_at 在尚未成班時是 null（自動產生的型別不會標出來，這裡手寫補上）
        Returns: {
          active_count: number
          formed_at: string | null
          min_attendance: number
        }[]
      }
      slot_taken_count: { Args: { p_slot_id: string }; Returns: number }
      submit_leave_request: {
        Args: {
          p_booking_id: string
          p_reason: string
          p_requested_slot_id?: string
        }
        Returns: {
          booking_id: string
          created_at: string
          customer_id: string
          handle_note: string | null
          handled_at: string | null
          handled_by: string | null
          handled_by_system: boolean
          id: string
          reason: string
          requested_slot_id: string | null
          status: string
          tenant_id: string
        }
        SetofOptions: {
          from: '*'
          to: 'leave_requests'
          isOneToOne: true
          isSetofReturn: false
        }
      }
      team_pending_leave_booking_ids: { Args: { p_tenant_id: string }; Returns: string[] }
      team_unavailable_times: {
        Args: { p_from: string; p_member_ids: string[]; p_tenant_id: string; p_to: string }
        Returns: {
          end_at: string
          id: string
          member_id: string
          start_at: string
        }[]
      }
      tenant_customer_booking_stats: {
        Args: { p_tenant_id: string }
        Returns: {
          customer_id: string
          last_seen_at: string
          total_bookings: number
        }[]
      }
      tenant_customer_recent_bookings: {
        Args: { p_customer_id?: string; p_limit: number; p_tenant_id: string }
        Returns: {
          booking_id: string
          created_at: string
          customer_id: string
          rn: number
          service_name: string | null
          start_at: string | null
          status: string
        }[]
      }
      tenant_team_member_names: {
        Args: { p_tenant_id: string }
        Returns: {
          display_name: string | null
          id: string
          role: string
          user_id: string | null
        }[]
      }
      weekly_summary_customer_counts: {
        Args: { p_week_start: string }
        Returns: { booking_count: number; user_id: string }[]
      }
      weekly_summary_member_counts: {
        Args: { p_week_start: string }
        Returns: { slot_count: number; user_id: string }[]
      }
      withdraw_leave_request: {
        Args: { p_request_id: string }
        Returns: {
          booking_id: string
          created_at: string
          customer_id: string
          handle_note: string | null
          handled_at: string | null
          handled_by: string | null
          handled_by_system: boolean
          id: string
          reason: string
          requested_slot_id: string | null
          status: string
          tenant_id: string
        }
        SetofOptions: {
          from: '*'
          to: 'leave_requests'
          isOneToOne: true
          isSetofReturn: false
        }
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, 'public'>]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema['Tables'] & DefaultSchema['Views'])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Views'])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Views'])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema['Tables'] & DefaultSchema['Views'])
    ? (DefaultSchema['Tables'] & DefaultSchema['Views'])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema['Tables']
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables']
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema['Tables']
    ? DefaultSchema['Tables'][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema['Tables']
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables']
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema['Tables']
    ? DefaultSchema['Tables'][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema['Enums']
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions['schema']]['Enums']
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions['schema']]['Enums'][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema['Enums']
    ? DefaultSchema['Enums'][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema['CompositeTypes']
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions['schema']]['CompositeTypes']
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions['schema']]['CompositeTypes'][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema['CompositeTypes']
    ? DefaultSchema['CompositeTypes'][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {},
  },
} as const
