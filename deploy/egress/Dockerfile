# syntax=docker/dockerfile:1
# Allowlisting forward proxy: the sandbox's only way out of its internal network.
FROM alpine:3.22

RUN apk add --no-cache tinyproxy

USER tinyproxy
EXPOSE 8888
ENTRYPOINT ["tinyproxy", "-d", "-c", "/etc/tinyproxy/tinyproxy.conf"]
