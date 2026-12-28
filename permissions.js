'use strict';

// Central fail-closed permission service shared by every module.
module.exports = function createPermissionService({ ownerId, isAdminId = () => false, isAdminFull = () => false }) {
  const OWNER_ID = String(ownerId);
  // isOwnerId: ONLY the fixed Bot Creator. isStaffId: Bot Creator or a Bot Admin the Creator promoted (v2.7).
  const isOwnerId = userId => userId != null && String(userId) === OWNER_ID;
  const isAnyAdminId = userId => userId != null && Boolean(isAdminId(String(userId)));
  // v2.8: a Bot Admin is LIMITED by default (free access, no Force Join/payment, but no Creator-level powers).
  // Only when the Bot Creator switches "Full Access" ON does a Bot Admin become staff (old v2.7 behaviour).
  const isStaffId = userId => isOwnerId(userId) || (isAnyAdminId(userId) && Boolean(isAdminFull()));
  const isLimitedAdminId = userId => isAnyAdminId(userId) && !isOwnerId(userId) && !isAdminFull();
  async function verifyGroupCreator(api, chatId, userId) {
    if (userId == null) return { allowed:false, verified:false, role:'unknown', error:new Error('Missing user ID') };
    try {
      const admins = await api.getChatAdministrators(chatId);
      const creator = admins.find(a => a && a.status === 'creator' && a.user && a.user.id != null);
      if (!creator) return { allowed:false, verified:false, role:'unknown', error:new Error('Telegram did not return a verifiable creator') };
      const allowed = String(creator.user.id) === String(userId);
      return { allowed, verified:true, role:allowed ? 'group_creator' : 'other', creatorId:String(creator.user.id) };
    } catch (error) {
      return { allowed:false, verified:false, role:'unknown', error };
    }
  }
  async function canManageChat(ctx, chatId) {
    // v3.3: কোনো গ্রুপের সেটিংস শুধু সেই গ্রুপের প্রকৃত Creator বদলাতে পারেন — Bot Creator/Bot Admin-ও অন্যের গ্রুপ বদলাতে পারেন না।
    if (!ctx || !ctx.from || chatId == null) return { allowed:false, verified:false, role:'unknown', error:new Error('Missing context') };
    const r = await verifyGroupCreator(ctx.api, chatId, ctx.from.id);
    return { ...r, error:r.error || null };
  }
  async function canManageCurrentGroup(ctx) {
    if (!ctx || !ctx.chat || !['group','supergroup'].includes(ctx.chat.type)) {
      return { allowed:false, verified:false, role:'unknown', error:new Error('Not a group chat') };
    }
    return canManageChat(ctx, ctx.chat.id);
  }
  return Object.freeze({ ownerId:OWNER_ID, isOwnerId, isStaffId, isLimitedAdminId, isAnyAdminId, verifyGroupCreator, canManageChat, canManageCurrentGroup });
};
