terraform {
  required_providers {
    google = {
      source  = "hashicorp/google"
      version = ">= 5.0"
    }
  }
}

variable "project_id" {
  type        = string
  description = "Google Cloud project id."
}

variable "region" {
  type        = string
  default     = "us-central1"
  description = "Region for the bucket and the Cloud Run service."
}

variable "service_name" {
  type        = string
  default     = "xuemint-render"
  description = "Cloud Run service name."
}

variable "bucket_name" {
  type        = string
  default     = "xuemint-render"
  description = "GCS bucket for project bundles and rendered output."
}

variable "image" {
  type        = string
  description = "Container image built from packages/gcp-cloud-run/Dockerfile."
}

resource "google_storage_bucket" "renders" {
  name                        = var.bucket_name
  location                    = var.region
  uniform_bucket_level_access = true
}

resource "google_service_account" "render" {
  account_id   = "${var.service_name}-sa"
  display_name = "Xuemint render service"
}

resource "google_storage_bucket_iam_member" "render_objects" {
  bucket = google_storage_bucket.renders.name
  role   = "roles/storage.objectAdmin"
  member = "serviceAccount:${google_service_account.render.email}"
}

resource "google_cloud_run_v2_service" "render" {
  name     = var.service_name
  location = var.region

  template {
    service_account = google_service_account.render.email
    timeout         = "3600s"

    containers {
      image = var.image

      ports {
        container_port = 8080
      }

      env {
        name  = "XUEMINT_BUCKET"
        value = google_storage_bucket.renders.name
      }

      resources {
        limits = {
          cpu    = "4"
          memory = "8Gi"
        }
      }
    }
  }
}

resource "google_cloud_run_v2_service_iam_member" "invoker" {
  name     = google_cloud_run_v2_service.render.name
  location = google_cloud_run_v2_service.render.location
  role     = "roles/run.invoker"
  member   = "serviceAccount:${google_service_account.render.email}"
}
