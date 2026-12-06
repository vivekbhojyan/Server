class SSEHub {
  constructor() {
    this.deploymentClients = new Map(); // deploymentId -> Set<res>
    this.projectLogClients = new Map(); // projectId -> Set<res>
  }

  subscribeDeployment(deploymentId, res) {
    if (!this.deploymentClients.has(deploymentId)) {
      this.deploymentClients.set(deploymentId, new Set());
    }
    this.deploymentClients.get(deploymentId).add(res);
    res.on('close', () => {
      const set = this.deploymentClients.get(deploymentId);
      if (set) {
        set.delete(res);
        if (set.size === 0) this.deploymentClients.delete(deploymentId);
      }
    });
  }

  emitDeployment(deploymentId, eventName, data) {
    const set = this.deploymentClients.get(deploymentId);
    if (!set) return;
    const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of set) {
      try {
        res.write(payload);
      } catch {
        // ignore broken pipe
      }
    }
  }

  subscribeProjectLogs(projectId, res) {
    if (!this.projectLogClients.has(projectId)) {
      this.projectLogClients.set(projectId, new Set());
    }
    this.projectLogClients.get(projectId).add(res);
    res.on('close', () => {
      const set = this.projectLogClients.get(projectId);
      if (set) {
        set.delete(res);
        if (set.size === 0) this.projectLogClients.delete(projectId);
      }
    });
  }

  emitProjectLog(projectId, line, stream = 'stdout') {
    const set = this.projectLogClients.get(projectId);
    if (!set) return;
    const payload = `event: log\ndata: ${JSON.stringify({ ts: new Date().toISOString(), stream, line })}\n\n`;
    for (const res of set) {
      try {
        res.write(payload);
      } catch {
        // ignore
      }
    }
  }
}

module.exports = new SSEHub();
