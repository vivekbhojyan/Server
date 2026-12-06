const express = require('express');
const store = require('../db/store');
const sseHub = require('../engine/sseHub');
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
