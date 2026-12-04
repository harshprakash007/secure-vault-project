package com.securevault.account;

import java.util.Optional;

import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.transaction.annotation.Transactional;

public interface AccountRepository extends JpaRepository<Account, String> {

    /**
     * Email addresses match without regard to case: Alice@x.com and alice@x.com are one account.
     * The database enforces that too (V2's unique index on lower(email_address)); "first, oldest"
     * only matters for a database that already held two such rows before V2.
     */
    default Optional<Account> findByEmailIgnoreCase(String email) {
        return findFirstByEmailAddressIgnoreCaseOrderByRegisteredAtAsc(email);
    }

    Optional<Account> findFirstByEmailAddressIgnoreCaseOrderByRegisteredAtAsc(String emailAddress);

    Optional<Account> findByVerificationToken(String verificationToken);

    /**
     * Locks the account's row until the transaction ends (SELECT ... FOR UPDATE). Used to
     * make per-account checks, like "at most 50 files", run one at a time per account.
     */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select a from Account a where a.id = :id")
    Optional<Account> lockById(@Param("id") String id);

    /**
     * Changes only these columns. Saving the whole loaded entity instead would also write
     * back every other column as it was when loaded, undoing a password reset made meanwhile.
     */
    @Modifying
    @Transactional
    @Query("update Account a set a.verified = true, a.verificationToken = null, a.tokenExpiresAt = null where a.id = :id")
    int markVerified(@Param("id") String id);

    /**
     * Turns an account into a Google account. If its email was never verified, whoever created
     * it may not own the address, so its password is discarded: only the real Google account
     * holder gets in.
     */
    @Modifying
    @Transactional
    @Query("update Account a set a.authProvider = 'google', a.providerId = :googleId, a.verified = true, "
            + "a.verificationToken = null, a.tokenExpiresAt = null, a.credentialHash = '" + Account.NO_PASSWORD + "' "
            + "where a.id = :id")
    int linkGoogle(@Param("id") String id, @Param("googleId") String googleId);

    @Modifying
    @Transactional
    @Query("update Account a set a.credentialHash = :hash where a.id = :id")
    int updateCredentialHash(@Param("id") String id, @Param("hash") String hash);

    /** The database cascades to the account's files, tickets and login codes. */
    @Modifying
    @Transactional
    @Query("delete from Account a where a.id = :id")
    int deleteByIdReturningCount(@Param("id") String id);
}
