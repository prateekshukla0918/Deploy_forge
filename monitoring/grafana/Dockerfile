FROM grafana/grafana:12.1.1
COPY datasource.yml /etc/grafana/provisioning/datasources/prometheus.yaml
COPY provider.yml /etc/grafana/provisioning/dashboards/provider.yaml
COPY dashboards/ /etc/deployforge/
