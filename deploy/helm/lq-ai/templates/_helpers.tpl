{{/*
Common name helpers — mirrors the standard Helm chart pattern.
*/}}
{{- define "lq-ai.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{- define "lq-ai.fullname" -}}
{{- if .Values.fullnameOverride -}}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- $name := default .Chart.Name .Values.nameOverride -}}
{{- if contains $name .Release.Name -}}
{{- .Release.Name | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}
{{- end -}}

{{- define "lq-ai.chart" -}}
{{- printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{- define "lq-ai.labels" -}}
helm.sh/chart: {{ include "lq-ai.chart" . }}
{{ include "lq-ai.selectorLabels" . }}
{{- if .Chart.AppVersion }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
{{- end }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end -}}

{{- define "lq-ai.selectorLabels" -}}
app.kubernetes.io/name: {{ include "lq-ai.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end -}}

{{/*
Image tag for the LQ.AI images. From v0.10.0 the project publishes each release
under a -k8s tag too. The images are the same; the separate tag lets GitHub count
downloads for Kubernetes (ADR 0025). Anything that isn't one of those releases,
such as an older version, "latest" or your own registry, is used as given.
*/}}
{{- define "lq-ai.imageTag" -}}
{{- $tag := .Values.image.tag | default .Chart.AppVersion | toString -}}
{{- $suffix := "" -}}
{{- if and (eq .Values.image.registry "ghcr.io") (eq .Values.image.owner "legalquants") (regexMatch "^v[0-9]+\\.[0-9]+\\.[0-9]+$" $tag) -}}
{{- if semverCompare ">=0.10.0" $tag -}}
{{- $suffix = .Values.image.tagSuffix | default "" -}}
{{- end -}}
{{- end -}}
{{- printf "%s%s" $tag $suffix -}}
{{- end -}}

{{/*
ServiceAccount sanity check.
If operators set serviceAccount.create=false, they MUST also set
serviceAccount.name to an existing SA. Otherwise pods reference a
non-existent SA and fail admission silently. Fail fast at install time
with a clear message instead.
*/}}
{{- define "lq-ai.serviceAccountName" -}}
{{- if .Values.serviceAccount.create -}}
{{- default (include "lq-ai.fullname" .) .Values.serviceAccount.name -}}
{{- else -}}
{{- if not .Values.serviceAccount.name -}}
{{- fail "serviceAccount.create=false requires serviceAccount.name to be set to an existing ServiceAccount in the target namespace" -}}
{{- else -}}
{{- .Values.serviceAccount.name -}}
{{- end -}}
{{- end -}}
{{- end -}}
