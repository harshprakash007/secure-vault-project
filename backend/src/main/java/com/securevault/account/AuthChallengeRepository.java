package com.securevault.account;

import java.time.Instant;
import java.util.Optional;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.transaction.annotation.Transactional;

public interface AuthChallengeRepository extends JpaRepository<AuthChallenge, String> {

    Optional<AuthChallenge> findFirstByAccountIdOrderByExpiresAtDesc(String accountId);

    @Modifying
    @Transactional
    @Query("delete from AuthChallenge c where c.accountId = :accountId")
    int deleteAllForAccount(@Param("accountId") String accountId);

    @Modifying
    @Transactional
    @Query("delete from AuthChallenge c where c.id = :id")
    int deleteByIdReturningCount(@Param("id") String id);

    /**
     * Reserves one guess before the code is checked. One conditional UPDATE is atomic
     * in Postgres, so parallel requests can never get more than the limit in total:
     * once attempts reaches it, the WHERE matches nothing and 0 is returned.
     */
    @Modifying
    @Transactional
    @Query("update AuthChallenge c set c.attempts = c.attempts + 1 where c.id = :id and c.attempts < :limit")
    int reserveAttempt(@Param("id") String id, @Param("limit") int limit);

    @Modifying
    @Transactional
    @Query("delete from AuthChallenge c where c.expiresAt <= :now")
    int deleteExpired(@Param("now") Instant now);
}
