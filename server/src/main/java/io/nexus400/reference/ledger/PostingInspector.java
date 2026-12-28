package io.nexus400.reference.ledger;

import java.util.List;

/** Looks at every posting inside its own transaction and returns the identifiers of the risk flags it raised. It never refuses one. */
public interface PostingInspector {

    List<String> inspect(Posting posting);
}
