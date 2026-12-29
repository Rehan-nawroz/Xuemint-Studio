output "bucket_name" {
  description = "GCS bucket for project bundles and rendered output."
  value       = google_storage_bucket.renders.name
}

output "service_url" {
  description = "Cloud Run service URL to POST /render to."
  value       = google_cloud_run_v2_service.render.uri
}

output "service_account" {
  description = "Service account the Cloud Run service runs as."
  value       = google_service_account.render.email
}
