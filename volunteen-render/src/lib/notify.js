const db = require('../db');

function notify(userId, kind, title, body = '', link = '') {
  db.get().prepare('INSERT INTO notifications (user_id,kind,title,body,link) VALUES (?,?,?,?,?)').run(userId, kind, title, body, link);
}

function audit(actorId, action, entity = null, entityId = null, meta = {}, subjectUserId = null) {
  db.get().prepare('INSERT INTO activity_log (actor_id,subject_user_id,action,entity,entity_id,meta) VALUES (?,?,?,?,?,?)')
    .run(actorId, subjectUserId, action, entity, entityId, JSON.stringify(meta));
}

module.exports = { notify, audit };
