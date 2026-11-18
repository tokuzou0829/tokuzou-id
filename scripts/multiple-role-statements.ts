export const multipleRoleStatements = [
  `create table if not exists identity_user_role (
      user_id text not null constraint identity_user_role_user_id_user_id_fk references "user" (id) on delete cascade,
      role_id text not null constraint identity_user_role_role_id_identity_role_id_fk references identity_role (id),
      constraint identity_user_role_user_id_role_id_pk primary key (user_id, role_id)
    )`,
  `create index if not exists identity_user_role_role_idx on identity_user_role (role_id)`,
  `create table if not exists identity_invitation_role (
      invitation_id text not null constraint identity_invitation_role_invitation_id_invitation_id_fk references invitation (id) on delete cascade,
      role_id text not null constraint identity_invitation_role_role_id_identity_role_id_fk references identity_role (id),
      constraint identity_invitation_role_invitation_id_role_id_pk primary key (invitation_id, role_id)
    )`,
  `create index if not exists identity_invitation_role_role_idx on identity_invitation_role (role_id)`,
  `insert into identity_user_role (user_id, role_id)
      select u.id, trim(assigned.id) from "user" u
      cross join lateral unnest(string_to_array(coalesce(nullif(u.role, ''), 'user'), ',')) assigned(id)
      on conflict do nothing`,
  `insert into identity_invitation_role (invitation_id, role_id)
      select id, role_id from invitation on conflict do nothing`,
]
