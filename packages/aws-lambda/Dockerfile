# Xuemint Studio render function on AWS Lambda (BM13).
# Build context is the repository root:
#   docker build -f packages/aws-lambda/Dockerfile -t xuemint-lambda .
# The SAM template (template.yaml) builds this image with DockerContext = packages/aws-lambda;
# use the repository root as context when building by hand.
FROM public.ecr.aws/lambda/nodejs:22

# Static FFmpeg build (the same runtime dependency the root Dockerfile installs from Debian).
RUN dnf install -y --setopt=install_weak_deps=0 tar xz curl-minimal \
 && curl -fsSL --retry 3 -o /tmp/ffmpeg.tar.xz https://johnvansickle.com/ffmpeg/releases/ffmpeg-release-amd64-static.tar.xz \
 && mkdir -p /opt/ffmpeg \
 && tar -xJf /tmp/ffmpeg.tar.xz -C /opt/ffmpeg --strip-components=1 \
 && ln -s /opt/ffmpeg/ffmpeg /usr/local/bin/ffmpeg \
 && ln -s /opt/ffmpeg/ffprobe /usr/local/bin/ffprobe \
 && rm -f /tmp/ffmpeg.tar.xz \
 && dnf clean all

ENV XUEMINT_FFMPEG=/opt/ffmpeg/ffmpeg \
    XUEMINT_FFPROBE=/opt/ffmpeg/ffprobe

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json tsconfig.json /var/task/
COPY packages /var/task/packages
COPY scripts /var/task/scripts

RUN corepack enable \
 && cd /var/task \
 && pnpm install --frozen-lockfile \
 && pnpm typecheck

CMD ["packages/aws-lambda/dist/handler.handler"]
