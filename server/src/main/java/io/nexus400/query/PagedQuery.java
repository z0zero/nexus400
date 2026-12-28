package io.nexus400.query;

import java.util.List;
import org.springframework.jdbc.core.simple.JdbcClient;

/**
 * A collection query over one read view. Columns are aliased to the snake-case form of the record components.
 *
 * @param order must be unique per row, or pages could overlap
 */
public record PagedQuery<T>(Class<T> type, String columns, String from, String order) {

    public PageResult<T> page(JdbcClient jdbc, Filter filter, PageRequest page) {
        long total = jdbc.sql("select count(*) from " + from + filter.where()).params(filter.values()).query(Long.class).single();
        List<T> items = jdbc.sql("select " + columns + " from " + from + filter.where() + " order by " + order
                        + " offset :pageOffset rows fetch next :pageSize rows only")
                .params(filter.values())
                .param("pageOffset", page.offset())
                .param("pageSize", page.size())
                .query(type)
                .list();
        return new PageResult<>(items, page.number(), page.size(), total);
    }
}
