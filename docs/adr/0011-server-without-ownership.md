# 0011. The server does not own its tables

Status: accepted

## Context

Triggers keep journals, the audit log and its seals append-only. They stop every ordinary statement, but the owner of a table can switch a trigger off. The login of the server was the owner, because the server applied its own migrations. Whoever got hold of that login could have changed posted records without a trace.

## Decision

Two roles share the work. An owner has every object and applies the migrations with the command `migrate`, a process that ends afterwards. The running server signs in as a member of `nexus_engine`, a group that gets each right by name in a migration. It only compares the schema when it starts, and it refuses a login that has the rights of the owner.

Where the engine needs a little more than its rights allow, a function with the rights of the owner does exactly that one thing: the lock before the audit log is sealed, and discarding a batch run that was refused at its first step. The functions that replace the bank of a sandbox work the same way. They refuse a database without the mark of a sandbox, which is its comment and can only be set by the owner.

The guards inside the database do not trust the login either. The functions that check a journal have a search path of their own, because a temporary table would otherwise hide the table they mean. A journal takes no line beyond the number in its header, whenever its balance was checked. A completed step or run of a batch cannot be changed, and discarding relies on that.

A row lock needs the right to change the row. Reversals and vaults therefore take a lock on a name, since journals and branches are never changed.

## Consequences

- The password of the owner is needed for a migration only, and the running server never sees it.
- A migration and a start are two steps. A server on a schema that is behind ends with a message that names the missing command.
- Whoever adds a table has to decide what the server may do with it. A test reads the real rights from PostgreSQL and fails until that is written down.
- The server still posts journals and updates balances. Whoever steals its login can post, but cannot change or remove what was posted.
- The server also records its batch runs itself. Whoever steals its login can insert runs that never took place, and the bank then refuses the real ones as completed. The history of a run is only protected once it is stored. A run would need a proof that the login cannot write, and nothing in this design gives one.
- An administrator creates the roles. An existing database needs that once, and its next migration grants the rights.
- Rights on the database itself and the mark of a sandbox are not part of a dump. The script that creates the roles also sets these rights, for every new database. The server checks both when it starts, so a restore that forgot them is noticed.
