package com.securevault.asset;

import java.time.Instant;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.transaction.annotation.Transactional;

public interface AccessTicketRepository extends JpaRepository<AccessTicket, String> {

    long countByAssetId(String assetId);

    @Modifying
    @Transactional
    @Query("delete from AccessTicket t where t.id = :id")
    int deleteByIdReturningCount(@Param("id") String id);

    @Modifying
    @Transactional
    @Query("delete from AccessTicket t where t.validUntil <= :now")
    int deleteExpired(@Param("now") Instant now);
}
