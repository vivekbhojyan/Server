const express = require('express');
const store = require('../db/store');
const sseHub = require('../engine/sseHub');
const { executeDeployment, cancelDeployment } = require('../engine/deployer');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

router.get('/:id', (req, res) => {
  const deployment = store.findDeploymentById(req.params.id);
  if (!deployment) return res.status(404).json({ error: 'Deployment not found.' });
  if (req.user.role !== 'admin' && deployment.userId !== req.user.id) {
    return res.status(403).json({ error: 'Access denied.' });
  }
  res.json({ deployment });
});

router.post('/:id/cancel', (req, res) => {
  const deployment = store.findDeploymentById(req.params.id);
  if (!deployment) return res.status(404).json({ error: 'Deployment not found.' });
  if (req.user.role !== 'admin' && deployment.userId !== req.user.id) {
    return res.status(403).json({ error: 'Access denied.' });
  }
  const cancelled = cancelDeployment(deployment.id);
  if (!cancelled) {
    return res.status(409).json({ error: 'Deployment is not currently active.' });
  }
  res.json({ cancelling: true, deploymentId: deployment.id });
});

router.post('/:id/retry', async (req, res) => {
  try {
    const deployment = store.findDeploymentById(req.params.id);
    if (!deployment) return res.status(404).json({ error: 'Deployment not found.' });
    if (req.user.role !== 'admin' && deployment.userId !== req.user.id) {
      return res.status(403).json({ error: 'Access denied.' });
    }
    const newDeployment = await executeDeployment(deployment.projectId, req.user.id, req);
    res.status(202).json({ deployment: newDeployment });
  } catch (err) {
    res.status(409).json({ error: err.message });
  }
});

router.get('/:id/stream', (req, res) => {
  const deployment = store.findDeploymentById(req.params.id);
  if (!deployment) return res.status(404).json({ error: 'Deployment not found.' });
  if (req.user.role !== 'admin' && deployment.userId !== req.user.id) {
    return res.status(403).json({ error: 'Access denied.' });
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });

  // Send current snapshot immediately
  res.write(`event: snapshot\ndata: ${JSON.stringify(deployment)}\n\n`);
  sseHub.subscribeDeployment(deployment.id, res);
});

module.exports = router;
